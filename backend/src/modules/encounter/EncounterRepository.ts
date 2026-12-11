import { Prisma, PrismaClient, Attendance, Admission, type BodyPart, type ScanCategory } from '@prisma/client';
import { BaseRepository } from '../../shared/base/BaseRepository';
import { 
  CreateEncounterDTO, UpdateEncounterDTO, EncounterFilters, 
  AddDiagnosisDTO, AddVitalsDTO, AddPrescriptionDTO, AddLabTestDTO, WorklistQuery
} from './EncounterTypes';
import { getCounterService } from '../../services/CounterService';
import { MarService } from '../nursing/NursingService';
import { NotFoundError, ConflictError, ValidationError, UnauthorizedError } from '../../utils/errors';
import { resolveNHISPrescriber, validateNHISPrescribingLevel, type NHISPrescriberAccount } from './NHISPrescribingRules';
import { decreaseDepartmentStockBalance, increaseDepartmentStockBalance } from '../stockItem/StockItemRepository';
import { releaseBedForAttendance } from '../bed/bedOccupancy';
import { appendStockMovementAudit } from '../stockTransaction/stockMovementAudit';
import { appendClinicalRecordAudit } from './clinicalAudit';
import { appendRefundFinancialAudit, appendStructuredFinancialAudit } from '../bill/financialAudit';
import { roundMoney, refundableAmount } from '../../utils/refunds';
import { appendAuditLogWithinTransaction } from '../../services/auditChain';

/** BMI uses the stored metric units: weight in kg and height in cm. */
const calculateVitalsBMI = (weight: unknown, height: unknown): number | null => {
  const weightKg = Number(weight);
  const heightCm = Number(height);
  if (!Number.isFinite(weightKg) || weightKg <= 0 ||
      !Number.isFinite(heightCm) || heightCm <= 0) return null;
  return Math.round((weightKg / Math.pow(heightCm / 100, 2)) * 10) / 10;
};

// ✅ FIXED: Extends BaseRepository for enterprise consistency
/** "Live" visit window (see findManyEncounters). */
/**
 * Resolve facility-level patient classification separately from diagnosis-episode classification.
 * Older API clients may omit it; in that case derive it from prior non-cancelled attendances.
 */
export const resolvePatientClassification = (
  provided: unknown,
  hasPreviousAttendance: boolean,
): 'NEW' | 'OLD' => {
  if (provided == null || provided === '') return hasPreviousAttendance ? 'OLD' : 'NEW';
  if (provided !== 'NEW' && provided !== 'OLD') {
    throw new ValidationError('Invalid patient classification; expected NEW or OLD');
  }
  return provided;
};

/** Prisma stores Scan.result as text; template-based clients may send a JSON object. */
export const serializeScanResultForStorage = (value: unknown): string | null | undefined => {
  if (value === undefined || value === null) return value;
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
};

export const LIVE_PENDING_DAYS = 14;
export const LIVE_RECENT_HOURS = 72;

/**
 * Worklist windows. A worklist is a queue of work still to do, so it must not grow forever:
 *  - open work (visit pending, test requested, drug prescribed, procedure scheduled): last 30 days
 *    (admitted patients are always included, however long ago they were admitted)
 *  - finished work (result completed, drug dispensed): kept for 72 hours so results can be reviewed
 * Older items stay on the patient's record; they just stop crowding the queue.
 */
// Expiry is recorded as a calendar date. Keep stock eligible through that day.
const startOfCurrentDay = (): Date => {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  return today;
};

export const WORKLIST_OPEN_DAYS = 30;
export const WORKLIST_DONE_HOURS = 72;
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000);
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

/**
 * A queue is sorted by what the desk has to do now, not by when a visit happened to start.
 *  0 - opened today and still open: today's work
 *  1 - admitted on an earlier date: an inpatient is still your work, however long they have been in
 *  2 - opened earlier and still pending: overdue, nobody closed it
 *  3 - closed: only ever surfaced by the completed and outstanding views
 */
export const attendanceQueueRank = (
  attendance: { status?: string | null; dateTime?: Date | string | null },
  now: Date = new Date(),
): number => {
  const status = String(attendance?.status || '');
  if (!['pending', 'in_progress', 'admitted'].includes(status)) return 3;
  const at = attendance?.dateTime ? new Date(attendance.dateTime) : null;
  const readable = !!at && !Number.isNaN(at.getTime());
  if (readable && (at as Date).toDateString() === now.toDateString()) return 0;
  return status === 'admitted' ? 1 : 2;
};

/** Within one rank the longest waiting patient is first; an unreadable date cannot claim the front. */
export const queueTimeKey = (value: Date | string | null | undefined): number => {
  const ms = value ? new Date(value).getTime() : NaN;
  return Number.isNaN(ms) ? Number.MAX_SAFE_INTEGER : ms;
};

export const compareAttendanceQueueRows = <T extends { status?: string | null; dateTime?: Date | string | null }>(
  a: T,
  b: T,
  now: Date = new Date(),
): number => {
  const byRank = attendanceQueueRank(a, now) - attendanceQueueRank(b, now);
  return byRank !== 0 ? byRank : queueTimeKey(a.dateTime) - queueTimeKey(b.dateTime);
};

/** Visits closed, in every sense of the word — nothing a worklist should keep offering as work. */
export const CLOSED_ATTENDANCE_STATUSES = ['completed', 'discharged', 'referred', 'absconded', 'expired', 'cancelled'];

/** An investigation asked for but never answered: the reason a closed visit shows on the warning tab. */
export const UNANSWERED_INVESTIGATION = {
  labTest: ['requested', 'in_progress'],
  scan: ['requested', 'in_progress'],
  procedure: ['scheduled', 'in_progress'],
} as const;

/** The most recent rows of a queue the server will read; beyond that the date filter has to narrow it. */
const WORKLIST_ROW_LIMIT = 500;

/** How a queue splits for the tab labels: today's work, inpatients still open, and what was left open too long. */
const bucketsOf = (items: Array<{ queueRank: number }>) => ({
  today: items.filter((i) => i.queueRank === 0).length,
  inpatients: items.filter((i) => i.queueRank === 1).length,
  overdue: items.filter((i) => i.queueRank === 2).length,
  closed: items.filter((i) => i.queueRank === 3).length,
});

// requireRole already admits super_admin through every role gate; a re-check inside a query has to
// agree with it, otherwise the route lets the request in and the repository rejects it with a 400.
const canSignClinicalRecord = (role?: string | null) => {
  const normalized = String(role || '').toLowerCase();
  return normalized === 'super_admin' || ['doctor', 'nurse', 'midwife'].includes(normalized);
};
const bodyParts: BodyPart[] = [
  'head', 'chest', 'neck', 'abdomen', 'pelvis', 'spine',
  'extremities', 'breast', 'eye', 'skeleton', 'other',
];

const normalizeScanCategory = (name: string, value?: unknown): ScanCategory => {
  const text = `${String(value || '')} ${name}`.toLowerCase();
  if (/ultrasound|sonograph/.test(text)) return 'ultrasound';
  if (/computed tomography|\bct\b|ct.scan/.test(text)) return 'ct_scan';
  if (/\bmri\b|magnetic resonance/.test(text)) return 'mri';
  if (/fluoroscopy/.test(text)) return 'fluoroscopy';
  if (/mammograph/.test(text)) return 'mammography';
  if (/pet.scan|positron emission/.test(text)) return 'pet_scan';
  if (/nuclear.medicine/.test(text)) return 'nuclear_medicine';
  if (/echocardiogram|\becho\b/.test(text)) return 'echocardiography';
  if (/bone.densitometry|dexa/.test(text)) return 'bone_densitometry';
  if (/dental.x.ray/.test(text)) return 'dental_xray';
  if (/x.ray|radiograph/.test(text)) return 'xray';
  if (/nuclear/.test(text)) return 'nuclear';
  return 'other';
};

const normalizeBodyPart = (value?: unknown): BodyPart => {
  const text = String(value || '').toLowerCase().replace(/[^a-z]/g, '');
  return bodyParts.find((part) => text.includes(part)) || 'other';
};

export const validateClinicalDocumentation = (data: Record<string, any>) => {
    const outcomes = ['improved', 'stable', 'unchanged', 'deteriorated', 'deceased', 'unknown'];
    const allergyStatuses = ['not_reviewed', 'no_known_allergies', 'allergies_present'];
    if (data.clinicalOutcome != null && !outcomes.includes(String(data.clinicalOutcome))) {
      throw new ValidationError('Invalid clinical condition outcome');
    }
    if (data.allergyReviewStatus != null && !allergyStatuses.includes(String(data.allergyReviewStatus))) {
      throw new ValidationError('Invalid allergy review status');
    }
    for (const field of ['reviewOfSystems', 'physicalExamStructured']) {
      const value = data[field];
      if (value != null && (typeof value !== 'object' || Array.isArray(value))) {
        throw new ValidationError(`${field} must be a structured object keyed by clinical system`);
      }
    }
    for (const field of ['complaints', 'historyPresentingComplaint', 'physicalExamination', 'assessment', 'treatmentPlan', 'allergyReviewNotes']) {
      const value = data[field];
      if (value != null && typeof value !== 'string') throw new ValidationError(`${field} must be text`);
      if (typeof value === 'string' && value.length > 20000) throw new ValidationError(`${field} exceeds the maximum supported length`);
    }
  
};

export class EncounterRepository extends BaseRepository<Attendance, CreateEncounterDTO, UpdateEncounterDTO> {
 private marService: MarService;
  constructor(prisma: PrismaClient) {
    super(prisma, 'attendance');
    this.marService = new MarService(prisma);
  }

  async requireActorId(userId: string) {
    if (!userId) {
      throw new UnauthorizedError('Your sign-in is no longer valid. Please sign in again.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, isActive: true },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedError('Your sign-in is no longer valid. Please sign in again.');
    }

    return user.id;
  }

  private async requireEncounterId(encounterId: string) {
    const encounter = await this.prisma.attendance.findUnique({
      where: { id: encounterId },
      select: { id: true },
    });
    if (!encounter) throw new NotFoundError('Encounter', encounterId);
    return encounter.id;
  }

  /**
   * A finalized clinical assessment is a signed record. Clinical assessment,
   * diagnosis, prescription and recorded-vital corrections must use an approved
   * addendum/correction process rather than overwriting the signed content.
   * Lock the attendance row so finalization and a concurrent edit serialize.
   */
  private async requireUnfinalizedClinicalEncounter(encounterId: string, db: any = this.prisma) {
    if (typeof db.$queryRaw === 'function') {
      await db.$queryRaw`SELECT "id" FROM "Attendance" WHERE "id" = ${encounterId} FOR UPDATE`;
    }
    const encounter = await db.attendance.findUnique({
      where: { id: encounterId },
      select: {
        id: true,
        status: true,
        finalizedAt: true,
        encounterCategory: true,
        patientId: true,
        attendanceType: true,
        dateTime: true,
      },
    });
    if (!encounter) throw new NotFoundError('Encounter', encounterId);
    if (['discharged', 'referred', 'absconded', 'completed', 'cancelled'].includes(String(encounter.status))) {
      throw new ConflictError('Clinical records cannot be changed for a closed encounter');
    }
    // A signed consultation remains editable while its attendance is open (pending or active).
    // Clinical editing is blocked only after the attendance is closed.
    if (encounter.finalizedAt && !['pending', 'in_progress'].includes(String(encounter.status))) {
      throw new ConflictError('This clinical record is finalized and cannot be overwritten. Use the facility-approved correction/addendum process.');
    }
    return encounter;
  }

  private async requireOpenEncounter(encounterId: string, db: any = this.prisma) {
    // Serialize clinical service writes with discharge/finalization when called in a
    // transaction. A plain status read can otherwise race with encounter closure.
    if (typeof db.$queryRaw === 'function') {
      await db.$queryRaw`SELECT "id" FROM "Attendance" WHERE "id" = ${encounterId} FOR UPDATE`;
    }
    const encounter = await db.attendance.findUnique({
      where: { id: encounterId },
      select: { id: true, status: true, finalizedAt: true },
    });
    if (!encounter) throw new NotFoundError('Encounter', encounterId);
    if (['discharged', 'referred', 'absconded', 'completed', 'cancelled'].includes(encounter.status)) {
      throw new ConflictError('Clinical service orders cannot be added or changed for a closed encounter');
    }
    // A clinician's signature finalizes the consultation note, not the whole attendance.
    // Keep the attendance open for follow-on orders (labs, scans, procedures, services,
    // prescriptions and related workflow). The status guard above remains the hard stop
    // after discharge, referral, completion, cancellation or other attendance closure.
    return encounter.id;
  }
  

  // ============================================
  // CORE ENCOUNTER OPERATIONS
  // ============================================
  
  private validateClinicalDocumentation(data: Record<string, any>) {
    validateClinicalDocumentation(data);
  }

  async create(data: CreateEncounterDTO, userId: string) {
    this.validateClinicalDocumentation(data as Record<string, any>);
    const actorId = await this.requireActorId(userId);
    const previousAttendance = await this.prisma.attendance.findFirst({
      where: { patientId: data.patientId, status: { not: 'cancelled' } },
      select: { id: true },
    });
    const patientClassification = resolvePatientClassification(data.patientClassification, Boolean(previousAttendance));
    const counterService = getCounterService();
    return this.getModel().create({
      data: {
        attendanceNumber: counterService.nextAttendanceNumber(),
        patientId: data.patientId,
        patientClassification,
        attendanceType: data.attendanceType,
        paymentMode: data.paymentMode,
        nhisCCC: data.nhisCCC,
        insuranceProviderId: data.insuranceProviderId,
        
        // ✅ FIXED: Use complaint field directly (not complaints)
        complaints: data.complaints ?? data.complaint ?? '',
        medicalNotes: data.medicalNotes || '',
        historyPresentingComplaint: data.historyPresentingComplaint,
        reviewOfSystems: data.reviewOfSystems as any,
        physicalExamination: data.physicalExamination,
        physicalExamStructured: data.physicalExamStructured as any,
        assessment: data.assessment,
        treatmentPlan: data.treatmentPlan,
        clinicalOutcome: data.clinicalOutcome as any,
        allergyReviewStatus: data.allergyReviewStatus as any,
        allergyReviewNotes: data.allergyReviewNotes,
        providerId: data.providerId,
        
        status: 'pending',
        createdById: actorId,
        dateTime: new Date(), 
      },
      include: {
        // Medical Entries needs the active stay's bed/ward and admission
        // summary; without these relations the IPD banner incorrectly reports
        // that no ward or bed has been assigned.
        Ward: { select: { id: true, wardName: true, wardType: true } },
        Bed: { select: { id: true, bedNumber: true, wardId: true } },
        Admission: { select: { id: true, admissionNumber: true, admissionDate: true, status: true, dischargeDate: true, admissionType: true } },
        Patient: { select: {
          id: true, surname: true, otherNames: true, folderNumber: true, imageUrl: true, dateOfBirth: true, gender: true,
          allergies: { select: { id: true, allergen: true, reaction: true, severity: true, notes: true } },
        } }
      }
    });
  }

  async findById(id: string) {
    return this.getModel().findUnique({
      where: { id },
      include: {
        User_Attendance_providerIdToUser: { select: { id: true, fullName: true, role: true, licenseNumber: true, specialization: true, isActive: true } },
        Patient: { select: {
          id: true, surname: true, otherNames: true, folderNumber: true, imageUrl: true, dateOfBirth: true, gender: true, contact: true,
          allergies: { select: { id: true, allergen: true, reaction: true, severity: true, notes: true } },
          medicalHistories: { select: { id: true, condition: true, diagnosedAt: true, notes: true } },
          surgicalHistories: { select: { id: true, procedure: true, surgeryDate: true, notes: true } },
          familyHistories: { select: { id: true, relation: true, condition: true, notes: true } },
        } },
        CounterClient: { select: { id: true, name: true, ageYears: true, phone: true, registeredPatientId: true, Patient: { select: { id: true, surname: true, otherNames: true, folderNumber: true } } } },
        AttendanceDiagnosis: { include: { Diagnosis: true, User: { select: { fullName: true } } }, orderBy: { date: 'desc' } },
        Vitals: { include: { User: { select: { fullName: true } } }, orderBy: { recordedAt: 'desc' }, take: 5 },
        Medication: { include: { StockItem: { select: { id: true, name: true, currentStock: true, unitOfMeasure: true } }, ServiceCatalog: { include: { pricing: { where: { isActive: true }, orderBy: { effectiveDate: 'desc' }, take: 1 } } }, User_Medication_prescribedByIdToUser: { select: { fullName: true } }, User_Medication_dispensedByIdToUser: { select: { fullName: true } } } },
        LabTest: { include: { LabTestTemplate: true, ServiceCatalog: { select: { id: true, name: true, code: true } }, User_LabTest_createdByIdToUser: { select: { fullName: true } }, User_LabTest_performedByIdToUser: { select: { fullName: true } }, User_LabTest_verifiedByIdToUser: { select: { fullName: true } } }, orderBy: { requestedAt: 'desc' } },
        Procedure: { include: { ProcedureTemplate: true, ServiceCatalog: { select: { id: true, name: true, code: true } }, User_Procedure_performedByIdToUser: { select: { fullName: true } }, User_Procedure_createdByIdToUser: { select: { fullName: true } } } },
        Scan: { include: { ScanTemplate: true, ServiceCatalog: { select: { id: true, name: true, code: true } }, User_Scan_createdByIdToUser: { select: { fullName: true } }, User_Scan_performedByIdToUser: { select: { fullName: true } }, User_Scan_verifiedByIdToUser: { select: { fullName: true } } } },
        referral: { select: { id: true, referralNumber: true, referralType: true, referralReason: true, status: true } },
        ServiceRendered: { include: { ServiceCatalog: { include: { pricing: true } } } }
      }
    });
  }

  async findManyEncounters(filters: EncounterFilters) {
    const { patientId, counterClientId, attendanceType, status, paymentMode, dateFrom, dateTo, page = 1, limit = 1000 } = filters;
    const live = (filters as any).live === true || (filters as any).live === 'true';
    const where: any = {};
    if (patientId) where.patientId = patientId;
    if (counterClientId) where.counterClientId = counterClientId;
    if (attendanceType) {
      // one type, or several as "antenatal,delivery,postnatal"
      const types = String(attendanceType).split(',').map((x) => x.trim()).filter(Boolean);
      where.attendanceType = types.length > 1 ? { in: types } : types[0];
    }
    // status may be one value or a comma list: ?status=pending,admitted
    if (status) {
      const list = String(status).split(',').map((x) => x.trim()).filter(Boolean);
      where.status = list.length > 1 ? { in: list } : list[0];
    }
    if (paymentMode) where.paymentMode = paymentMode;
    if (dateFrom || dateTo) {
      where.dateTime = {};
      if (dateFrom) where.dateTime.gte = dateFrom;
      if (dateTo) where.dateTime.lte = dateTo;
    }

    // ?live=true -> what a hospital screen needs "right now":
    //   - every admitted patient, however long ago they were admitted
    //   - pending visits from the last LIVE_PENDING_DAYS days
    //   - every visit from the last LIVE_RECENT_HOURS hours (today's completed/discharged, shift handover)
    if (live) {
      const now = Date.now();
      where.AND = [
        {
          OR: [
            { status: 'admitted' },
            { status: 'pending', dateTime: { gte: new Date(now - LIVE_PENDING_DAYS * 86_400_000) } },
            { dateTime: { gte: new Date(now - LIVE_RECENT_HOURS * 3_600_000) } }
          ]
        }
      ];
    }

    // ✅ Uses BaseRepository pagination helper
    return this.findManyWithPagination({
      where, page, limit: Math.min(limit, 1000), orderBy: { dateTime: 'desc' },
      include: {
        Patient: { select: { id: true, surname: true, otherNames: true, folderNumber: true, imageUrl: true, dateOfBirth: true, gender: true, contact: true } },
        CounterClient: {
          // Patient is already selected above; do not combine relation-level select and include.
          select: { id: true, name: true, ageYears: true, phone: true, registeredPatientId: true, Patient: { select: { id: true, surname: true, otherNames: true, folderNumber: true } } },
        },
        AttendanceDiagnosis: { include: { Diagnosis: true }, orderBy: { date: 'desc' } },
        Vitals: { orderBy: { recordedAt: 'desc' }, take: 5 },
        Medication: { include: { StockItem: { select: { id: true, name: true, currentStock: true, unitOfMeasure: true } }, ServiceCatalog: { include: { pricing: { where: { isActive: true }, orderBy: { effectiveDate: 'desc' }, take: 1 } } }, User_Medication_prescribedByIdToUser: { select: { id: true, fullName: true } }, User_Medication_dispensedByIdToUser: { select: { id: true, fullName: true } } } },
        LabTest: { include: { LabTestTemplate: true, ServiceCatalog: { select: { id: true, name: true, code: true } } }, orderBy: { requestedAt: 'desc' } },
        Procedure: { include: { ProcedureTemplate: true, ServiceCatalog: { select: { id: true, name: true, code: true } } } },
        Scan: { include: { ScanTemplate: true, ServiceCatalog: { select: { id: true, name: true, code: true } } } },
        referral: { select: { id: true, referralNumber: true, referralType: true, status: true } }
      }
    });
  }

  private normalizeUpdateData(data: UpdateEncounterDTO) {
    const allowedKeys = new Set([
      'status',
      'complaints',
      'medicalNotes',
      'clinicalNotes',
      'historyPresentingComplaint',
      'reviewOfSystems',
      'physicalExamination',
      'physicalExamStructured',
      'assessment',
      'treatmentPlan',
      'clinicalOutcome',
      'allergyReviewStatus',
      'allergyReviewNotes',
      'providerId',
      'followUpDate',
      'dateTime',
      'attendanceType',
      'paymentMode',
      'nhisCCC',
      'insuranceProviderId',
      'corporateAccountId',
      'encounterCategory',
      'bedId',
      'wardId',
      'updatedById',
    ]);

    const normalized: Record<string, any> = {};
    const legacyClinicalNotes: Record<string, any> = {};

    Object.entries(data || {}).forEach(([key, value]) => {
      const nullableClinicalFields = new Set([
        'followUpDate', 'historyPresentingComplaint', 'reviewOfSystems', 'physicalExamination',
        'physicalExamStructured', 'assessment', 'treatmentPlan', 'clinicalOutcome',
        'allergyReviewStatus', 'allergyReviewNotes', 'providerId',
      ]);
      if (value === undefined || (value === null && !nullableClinicalFields.has(key))) return;
      if (key === 'followUpDate' && value === null) {
        normalized.followUpDate = null;
        return;
      }
      if (key === 'updatedAt') return;

      if (key === 'complaint') {
        normalized.complaints = value;
        return;
      }
      if (key === 'admissionType') {
        normalized.admissionType = value;
        return;
      }
      if (key === 'dateTime' || key === 'followUpDate') {
        const date = value instanceof Date ? value : new Date(value);
        if (Number.isNaN(date.getTime())) {
          throw new ValidationError(`Invalid ${key}`);
        }
        normalized[key] = date;
        return;
      }

      if (key === 'onsetDurationQuality' || key === 'treatmentNotes' || key === 'physicianNotes') {
        legacyClinicalNotes[key] = value;
        return;
      }

      if (key === 'status') {
        throw new ValidationError('Encounter status cannot be changed through the general update endpoint. Use the dedicated cancellation, admission, completion, discharge, referral or absconded workflow.');
      }

      if (allowedKeys.has(key)) {
        normalized[key] = value;
      }
    });

    if (Object.keys(legacyClinicalNotes).length) {
      const existingClinicalNotes = (data.clinicalNotes && typeof data.clinicalNotes === 'object' && !Array.isArray(data.clinicalNotes))
        ? { ...data.clinicalNotes }
        : {};

      const mappedLegacyClinicalNotes = {
        ...(legacyClinicalNotes.historyPresentingComplaint !== undefined ? { historyPresentingComplaint: legacyClinicalNotes.historyPresentingComplaint } : {}),
        ...(legacyClinicalNotes.onsetDurationQuality !== undefined ? { onsetDurationQuality: legacyClinicalNotes.onsetDurationQuality } : {}),
        ...(legacyClinicalNotes.physicalExamination !== undefined ? { physicalExamination: legacyClinicalNotes.physicalExamination } : {}),
        ...(legacyClinicalNotes.treatmentPlan !== undefined ? { treatmentPlan: legacyClinicalNotes.treatmentPlan } : {}),
        ...(legacyClinicalNotes.treatmentNotes !== undefined ? { treatmentNotes: legacyClinicalNotes.treatmentNotes } : {}),
        ...(legacyClinicalNotes.physicianNotes !== undefined ? { physicianNotes: legacyClinicalNotes.physicianNotes } : {}),
      };

      normalized.clinicalNotes = { ...existingClinicalNotes, ...mappedLegacyClinicalNotes };
    }

    return normalized;
  }

  async updateEncounter(id: string, data: UpdateEncounterDTO, userId: string) {
    this.validateClinicalDocumentation(data as Record<string, any>);
    const actorId = await this.requireActorId(userId);
    const normalizedData = this.normalizeUpdateData(data);
    const admissionType = normalizedData.admissionType;
    delete normalizedData.admissionType;
    if (Object.keys(normalizedData).length === 0 && admissionType === undefined) {
      throw new ValidationError('No editable attendance fields supplied');
    }
    normalizedData.updatedById = actorId;

    return this.prisma.$transaction(async (tx) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT "id" FROM "Attendance" WHERE "id" = ${id} FOR UPDATE`;
      }
      const currentClinicalRecord = await tx.attendance.findUnique({
        where: { id },
        select: { id: true, status: true, finalizedAt: true, attendanceType: true },
      });
      if (!currentClinicalRecord) throw new NotFoundError('Encounter', id);
      const clinicalKeys = [
        'complaints', 'historyPresentingComplaint', 'reviewOfSystems', 'physicalExamination',
        'physicalExamStructured', 'assessment', 'treatmentPlan', 'clinicalOutcome',
        'allergyReviewStatus', 'allergyReviewNotes', 'providerId', 'clinicalNotes', 'medicalNotes',
      ];
      if (currentClinicalRecord.finalizedAt && !['pending', 'in_progress'].includes(String(currentClinicalRecord.status)) && clinicalKeys.some((key) => Object.prototype.hasOwnProperty.call(normalizedData, key))) {
        throw new ConflictError('This clinical record is finalized and cannot be overwritten. Use the facility-approved correction/addendum process.');
      }
      if (admissionType !== undefined) {
        const admission = await tx.admission.findUnique({
          where: { attendanceId: id },
          select: { id: true },
        });
        if (!admission) {
          throw new ValidationError('Create an admission before updating its admission type');
        }
        await tx.admission.update({
          where: { id: admission.id },
          data: { admissionType },
        });
      }

      // Record the consultation fee only when the clinician first saves substantive
      // clinical documentation. Attendance registration itself remains uncharged.
      // The Service Catalogue owns the amount; bill generation later applies its
      // effective tariff and payer rules. The attendance row lock above makes this
      // check-and-create idempotent under concurrent saves.
      const consultationTypes = new Set([
        'general_consultation', 'specialist_consultation',
        'antenatal', 'emergency_acute', 'postnatal',
      ]);
      const clinicalDocumentationKeys = [
        // Presenting complaints and nursing allergy reviews are captured separately;
        // neither alone means the doctor has started the consultation.
        'historyPresentingComplaint', 'reviewOfSystems',
        'physicalExamination', 'physicalExamStructured', 'assessment',
        'treatmentPlan', 'clinicalNotes', 'medicalNotes',
      ];
      const consultationStarted = clinicalDocumentationKeys.some((key) => {
        if (!Object.prototype.hasOwnProperty.call(normalizedData, key)) return false;
        const value = normalizedData[key];
        if (value == null) return false;
        if (typeof value === 'string') return value.trim().length > 0;
        if (typeof value === 'object') return Object.keys(value).length > 0;
        return true;
      });

      const attendanceType = String(currentClinicalRecord.attendanceType);
      const consultationActor = consultationStarted && consultationTypes.has(attendanceType)
        ? await tx.user.findUnique({ where: { id: actorId }, select: { role: true } })
        : null;
      const canRecordConsultationFee = consultationActor?.role === 'doctor'
        || (['antenatal', 'postnatal'].includes(attendanceType) && consultationActor?.role === 'midwife');

      if (consultationStarted && canRecordConsultationFee) {
        const existingConsultation = await tx.serviceRendered.findFirst({
          where: {
            attendanceId: id,
            ServiceCatalog: { serviceType: 'consultation' },
          },
          select: { id: true },
        });
        if (!existingConsultation) {
          const subType = currentClinicalRecord.attendanceType === 'specialist_consultation'
            ? 'specialist'
            : 'general';
          const consultationService = await tx.serviceCatalog.findFirst({
            where: { isActive: true, serviceType: 'consultation', subType },
            orderBy: [{ code: 'asc' }],
            select: { id: true, name: true, code: true },
          });
          if (!consultationService) {
            throw new ValidationError(
              `No active ${subType} consultation service is configured in the Service Catalogue. Configure it before recording the consultation.`,
            );
          }
          const rendered = await tx.serviceRendered.create({
            data: {
              attendanceId: id,
              serviceItemId: consultationService.id,
              quantity: 1,
              date: new Date(),
              performedById: actorId,
              notes: 'Automatically recorded when clinical consultation documentation was first saved.',
            },
          });
          await appendClinicalRecordAudit(tx, actorId, 'ServiceRendered', rendered.id, 'create', undefined, {
            id: rendered.id,
            attendanceId: id,
            serviceItemId: rendered.serviceItemId,
            quantity: rendered.quantity,
            performedById: actorId,
          }, {
            workflow: 'consultation_fee_recorded',
            attendanceType: currentClinicalRecord.attendanceType,
            serviceCode: consultationService.code,
            serviceName: consultationService.name,
          });
        }
      }

      return tx.attendance.update({
        where: { id },
        data: { ...normalizedData, updatedAt: new Date() },
        include: { Patient: { select: { id: true, surname: true, otherNames: true, folderNumber: true, imageUrl: true } } }
      });
    });
  }

  /**
   * Encounters may only be hard-deleted while they are still empty pending registrations.
   * Once clinical activity, billing, an admission, or maternal/nursing documentation exists,
   * preserve the record and use the appropriate cancellation/discharge workflow instead.
   */
  async delete(id: string) {
    return this.prisma.$transaction(async (tx) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT "id" FROM "Attendance" WHERE "id" = ${id} FOR UPDATE`;
      }

      const current = await tx.attendance.findUnique({
        where: { id },
        include: {
          _count: { select: {
            AttendanceDiagnosis: true, LabTest: true, Medication: true, Procedure: true, Scan: true,
            ServiceRendered: true, Vitals: true, nursingNotes: true, nursingTasks: true,
            antenatalVisits: true, deliveryRecords: true, abortionRecords: true, postnatalRecords: true,
            familyPlanningServices: true,
          } },
          Bill: { select: { id: true } },
          Admission: { select: { id: true, dischargeDate: true } },
        },
      });
      if (!current) throw new NotFoundError('Encounter', id);
      if (current.status !== 'pending') {
        throw new ConflictError('Only an empty pending encounter can be deleted. Use the appropriate clinical workflow for active or completed visits.');
      }
      const counts = current._count || {};
      const hasClinicalActivity = Object.values(counts).some((value: any) => Number(value) > 0);
      if (hasClinicalActivity || current.Bill || current.Admission) {
        throw new ConflictError('This encounter has clinical activity, billing, or an admission and cannot be deleted. Preserve the record and use the approved cancellation or correction workflow.');
      }

      return tx.attendance.delete({ where: { id } });
    });
  }

  async updateStatus(id: string, status: string, userId: string) {
    if (!['pending', 'in_progress', 'cancelled'].includes(status)) {
      throw new ValidationError('Use the dedicated admission, completion, discharge, referral or absconded workflow to change an encounter to that status');
    }
    const actorId = ['cancelled', 'in_progress', 'pending'].includes(status) ? await this.requireActorId(userId) : undefined;
    return this.prisma.$transaction(async (tx) => {
      // Use the same row lock as clinical writers and finalization. The activity
      // check and cancellation now share one transaction, closing the check/write race.
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT "id" FROM "Attendance" WHERE "id" = ${id} FOR UPDATE`;
      } else if (typeof tx.$queryRawUnsafe === 'function') {
        await tx.$queryRawUnsafe('SELECT "id" FROM "Attendance" WHERE "id" = $1 FOR UPDATE', id);
      }
      const current = await tx.attendance.findUnique({
        where: { id },
        include: {
          _count: { select: {
            AttendanceDiagnosis: true, LabTest: true, Medication: true, Procedure: true, Scan: true,
            ServiceRendered: true, Vitals: true, nursingNotes: true, nursingTasks: true,
            antenatalVisits: true, deliveryRecords: true, abortionRecords: true, postnatalRecords: true,
            familyPlanningServices: true,
          } },
          Bill: { select: { id: true } },
          Admission: { select: { id: true, dischargeDate: true } },
        },
      });
      if (!current) throw new NotFoundError('Encounter', id);
      // Reactivating a completed attendance (to in-progress or back to pending) is only meaningful
      // for a signed, registered OPD visit with no active admission: those are the only ones that
      // can be completed in the first place. A visit auto-closed overnight is reopened the same
      // way, and its auto-closed marker is cleared so a later manual completion is not mislabelled.
      const assertReopenable = () => {
        if (current.encounterCategory !== 'opd' || !current.finalizedAt || current.attendanceType === 'walk_in') {
          throw new ConflictError('Only a finalized, registered OPD attendance can be reactivated');
        }
        if (current.Admission && !current.Admission.dischargeDate) {
          throw new ConflictError('An attendance with an active admission cannot be reopened from Medical Entries');
        }
      };
      if (status === 'in_progress') {
        const reopeningCompleted = current.status === 'completed';
        if (current.status !== 'pending' && !reopeningCompleted) {
          throw new ConflictError('Only a pending or completed attendance can be activated');
        }
        if (current.encounterCategory !== 'opd' || !current.finalizedAt || current.attendanceType === 'walk_in') {
          throw new ConflictError('Only a finalized, registered OPD attendance can be activated');
        }
        if (reopeningCompleted && current.Admission && !current.Admission.dischargeDate) {
          throw new ConflictError('An attendance with an active admission cannot be reopened from Medical Entries');
        }
        const transition = await tx.attendance.updateMany({
          where: { id, status: current.status },
          data: { status: 'in_progress', updatedById: actorId, ...(reopeningCompleted ? { autoClosedAt: null } : {}) },
        });
        if (transition.count !== 1) throw new ConflictError('Attendance changed while activation was being saved. Refresh and try again.');
        return tx.attendance.findUnique({ where: { id } });
      }
      if (status === 'pending') {
        if (current.status === 'pending') return current;
        if (current.status !== 'completed') {
          throw new ConflictError('Only a completed attendance can be reactivated as pending. Other statuses change through their own workflow.');
        }
        assertReopenable();
        const transition = await tx.attendance.updateMany({
          where: { id, status: 'completed' },
          data: { status: 'pending', autoClosedAt: null, updatedById: actorId },
        });
        if (transition.count !== 1) throw new ConflictError('Attendance changed while it was being reactivated. Refresh and try again.');
        return tx.attendance.findUnique({ where: { id } });
      }
      if (current.status !== 'pending') throw new ConflictError('Only a pending encounter can be cancelled');
      const count = current._count || {};
      const hasClinicalActivity = Object.values(count).some((value: any) => Number(value) > 0);
      if (hasClinicalActivity || current.Bill || current.Admission) {
        throw new ConflictError('An encounter with clinical activity, billing or an admission cannot be cancelled through a generic status update');
      }
      await tx.attendance.update({
        where: { id },
        data: { status: 'cancelled', updatedById: actorId },
      });
      return tx.attendance.findUnique({ where: { id } });
    });
  }

  async finalizeClinicalRecord(id: string, userId: string) {
    const actorId = await this.requireActorId(userId);
    return this.prisma.$transaction(async (tx) => {
      // Finalisation is a clinical signature, not an administrative workflow action.
      const finalizingClinician = await tx.user.findUnique({
        where: { id: actorId },
        select: { id: true, role: true, isActive: true },
      });
      if (!finalizingClinician || !finalizingClinician.isActive ||
          !canSignClinicalRecord(finalizingClinician.role)) {
        throw new ValidationError('Only an active doctor, nurse, or midwife can finalize a clinical record');
      }

      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT "id" FROM "Attendance" WHERE "id" = ${id} FOR UPDATE`;
      }
      const record = await tx.attendance.findUnique({
        where: { id },
        include: {
          Patient: { select: { allergies: { select: { id: true, allergen: true, reaction: true, severity: true } } } },
        },
      });
      if (!record) throw new NotFoundError('Encounter', id);
      if (record.finalizedAt) throw new ConflictError('This clinical record has already been finalized');
      // The active clinician signing this record is the responsible provider.
      // Attendance creation must not pre-assign a clinician; attribution is made
      // here, at the point the clinician completes and signs the medical entries.
      const required: Array<[string, unknown]> = [
        ['presenting complaint', record.complaints],
        ['history of presenting complaint', record.historyPresentingComplaint],
        ['clinical assessment', record.assessment],
        ['management plan', record.treatmentPlan],
        ['clinical outcome', record.clinicalOutcome],
      ];
      const missing = required.filter(([, value]) => typeof value === 'string' ? !value.trim() : value === null || value === undefined)
        .map(([label]) => label);
      // Vital signs are deliberately not required to sign. They are recorded by nursing for the
      // doctor to review alongside the visit history, and what is useful varies by patient (for a
      // child, temperature and weight may be all that is taken), so a missing measurement must
      // never stop a clinician from finalizing the consultation.
      if (!record.reviewOfSystems || typeof record.reviewOfSystems !== 'object' ||
          !Object.values(record.reviewOfSystems as Record<string, unknown>).some(value => typeof value === 'string' && value.trim())) {
        missing.push('structured review of systems');
      }
      if (!record.physicalExamination?.trim()) missing.push('narrative physical examination');
      if (!record.physicalExamStructured || typeof record.physicalExamStructured !== 'object' ||
          !Object.values(record.physicalExamStructured as Record<string, unknown>).some(value => typeof value === 'string' && value.trim())) {
        missing.push('structured physical examination');
      }
      if (!record.allergyReviewStatus || record.allergyReviewStatus === 'not_reviewed') missing.push('allergy review');
      const recordedAllergies = record.Patient?.allergies || [];
      if (recordedAllergies.length > 0 && record.allergyReviewStatus === 'no_known_allergies') {
        missing.push('reconcile recorded patient allergies before confirming no known allergies');
      }
      if (record.allergyReviewStatus === 'allergies_present' && !record.allergyReviewNotes?.trim() && recordedAllergies.length === 0) {
        missing.push('allergy details / reaction');
      }
      if (missing.length) throw new ValidationError(`Cannot finalize clinical record. Complete: ${missing.join(', ')}.`);

      return tx.attendance.update({
        where: { id },
        data: {
          finalizedAt: new Date(),
          finalizedById: actorId,
          providerId: actorId,
          ...(record.allergyReviewStatus !== 'not_reviewed' && !record.allergyReviewedAt
            ? { allergyReviewedAt: new Date(), allergyReviewedById: actorId }
            : {}),
          updatedById: actorId,
        },
        include: { Patient: true, Vitals: { orderBy: { recordedAt: 'desc' }, take: 5 } },
      });
    });
  }

  // ============================================
  // CLINICAL SUB-RESOURCES (Diagnoses, Vitals, etc.)
  // ============================================

  async addDiagnosis(encounterId: string, data: AddDiagnosisDTO, userId: string) {
    const actorId = await this.requireActorId(userId);
    if (!data?.diagnosisId?.trim()) throw new ValidationError('A diagnosis must be selected');
    if (!['primary', 'additional', 'provisional'].includes(String(data.diagnosisType))) {
      throw new ValidationError('Invalid diagnosis type');
    }
    if (data.classification != null && !['NEW_DIAGNOSIS', 'OLD_DIAGNOSIS'].includes(String(data.classification))) {
      throw new ValidationError('Invalid HMIS diagnosis classification');
    }

    // Keep duplicate detection, primary-diagnosis replacement, and insertion atomic.
    // Previously, a duplicate primary diagnosis could demote the existing primary and
    // then throw, leaving the encounter without its intended primary diagnosis.
    return this.prisma.$transaction(async (tx) => {
      const encounter = await this.requireUnfinalizedClinicalEncounter(encounterId, tx);
      if (encounter.encounterCategory === 'opd' && !data.classification) {
        throw new ValidationError('HMIS diagnosis classification is required for OPD diagnoses');
      }

      const diagnosis = await tx.diagnosis.findUnique({ where: { id: data.diagnosisId } });
      if (!diagnosis) throw new NotFoundError('Diagnosis', data.diagnosisId);

      const existing = await tx.attendanceDiagnosis.findFirst({
        where: { attendanceId: encounterId, diagnosisId: data.diagnosisId },
        select: { id: true },
      });
      if (existing) throw new ConflictError('This diagnosis has already been added to the encounter');

      if (data.diagnosisType === 'primary') {
        await tx.attendanceDiagnosis.updateMany({
          where: { attendanceId: encounterId, diagnosisType: 'primary' },
          data: { diagnosisType: 'additional' },
        });
      }

      const created = await tx.attendanceDiagnosis.create({
        data: {
          attendanceId: encounterId,
          diagnosisId: data.diagnosisId,
          diagnosisType: data.diagnosisType,
          classification: data.classification,
          notes: data.notes,
          createdById: actorId,
          icdCode: diagnosis.icdCode || '',
        },
        include: { Diagnosis: true },
      });
      await appendClinicalRecordAudit(tx, actorId, 'AttendanceDiagnosis', created.id, 'create', undefined, {
        id: created.id, diagnosisId: created.diagnosisId, diagnosisType: created.diagnosisType,
        classification: created.classification, icdCode: created.icdCode, createdById: created.createdById,
      }, { workflow: 'diagnosis_added' });
      return created;
    }, { isolationLevel: 'Serializable' });
  }

  async updateDiagnosis(encounterId: string, diagnosisRowId: string, data: any, userId?: string) {
    const actorId = userId ? await this.requireActorId(userId) : undefined;
    return this.prisma.$transaction(async (tx) => {
      const encounter = await this.requireUnfinalizedClinicalEncounter(encounterId, tx);
      const current = await tx.attendanceDiagnosis.findFirst({ where: { id: diagnosisRowId, attendanceId: encounterId } });
      if (!current) throw new NotFoundError('Diagnosis in encounter', diagnosisRowId);
      const diagnosisType = data.diagnosisType ?? current.diagnosisType;
      const classification = data.classification ?? current.classification;
      if (!['primary', 'additional', 'provisional'].includes(String(diagnosisType))) throw new ValidationError('Invalid diagnosis type');
      if (classification != null && !['NEW_DIAGNOSIS', 'OLD_DIAGNOSIS'].includes(String(classification))) throw new ValidationError('Invalid HMIS diagnosis classification');
      if (encounter.encounterCategory === 'opd' && !classification) throw new ValidationError('HMIS diagnosis classification is required for OPD diagnoses');
      if (diagnosisType === 'primary') {
        await tx.attendanceDiagnosis.updateMany({ where: { attendanceId: encounterId, diagnosisType: 'primary', id: { not: diagnosisRowId } }, data: { diagnosisType: 'additional' } });
      }
      const updated = await tx.attendanceDiagnosis.update({ where: { id: diagnosisRowId }, data: {
        diagnosisType, classification, notes: data.notes !== undefined ? data.notes : current.notes,
      }, include: { Diagnosis: true } });
      await appendClinicalRecordAudit(tx, actorId, 'AttendanceDiagnosis', updated.id, 'update', {
        id: current.id, diagnosisId: current.diagnosisId, diagnosisType: current.diagnosisType,
        classification: current.classification, icdCode: current.icdCode,
      }, {
        id: updated.id, diagnosisId: updated.diagnosisId, diagnosisType: updated.diagnosisType,
        classification: updated.classification, icdCode: updated.icdCode,
      }, { workflow: 'diagnosis_updated' });
      return updated;
    });
  }

  async removeDiagnosis(encounterId: string, diagnosisId: string, userId?: string) {
    const actorId = userId ? await this.requireActorId(userId) : undefined;
    return this.prisma.$transaction(async (tx) => {
      await this.requireUnfinalizedClinicalEncounter(encounterId, tx);

      // Accept either the encounter-diagnosis row ID (used by the UI) or the
      // catalogue diagnosis ID (used by older callers).
      const existing = await tx.attendanceDiagnosis.findFirst({
        where: { attendanceId: encounterId, OR: [{ id: diagnosisId }, { diagnosisId }] },
        select: { id: true, diagnosisId: true, diagnosisType: true },
      });
      if (!existing) throw new NotFoundError('Diagnosis in encounter', diagnosisId);

      if (existing.diagnosisType === 'primary') {
        const otherDiagnoses = await tx.attendanceDiagnosis.count({
          where: { attendanceId: encounterId, id: { not: existing.id } },
        });
        if (otherDiagnoses > 0) {
          throw new ConflictError('Assign another diagnosis as primary before removing the current primary diagnosis');
        }
      }

      const deleted = await tx.attendanceDiagnosis.delete({ where: { id: existing.id } });
      await appendClinicalRecordAudit(tx, actorId, 'AttendanceDiagnosis', deleted.id, 'delete', {
        id: existing.id, diagnosisId: existing.diagnosisId, diagnosisType: existing.diagnosisType,
      }, undefined, { workflow: 'diagnosis_removed' });
      return deleted;
    });
  }

  private async getOrCreateANCVisit(tx: any, attendance: { id: string; patientId: string | null; dateTime: Date }, userId: string) {
    // An ANC booking and its visits belong to a named mother's card. A counter ticket has
    // no Patient row, so the antenatal chain cannot start from one.
    if (!attendance.patientId) throw new ValidationError('Antenatal care requires a registered patient');
    const existingVisit = await tx.aNCVisit.findUnique({ where: { attendanceId: attendance.id } });
    if (existingVisit) return existingVisit;

    let booking = await tx.antenatalBooking.findFirst({
      where: {
        patientId: attendance.patientId,
        OR: [
          { attendanceId: attendance.id },
          { currentAttendanceId: attendance.id },
          { isActive: true, isCompleted: false },
        ],
      },
      orderBy: { bookingDate: 'desc' },
    });

    if (!booking) {
      booking = await tx.antenatalBooking.create({
        data: {
          patientId: attendance.patientId,
          attendanceId: attendance.id,
          currentAttendanceId: attendance.id,
          bookingDate: attendance.dateTime,
          gravida: 1,
          para: 0,
          riskLevel: 'low',
          riskFactors: [],
          isActive: true,
          isCompleted: false,
          createdById: userId,
          iptpDoses: {},
          ttDoses: {},
          previousCSection: false,
          malariaTested: false,
          malariaPositive: false,
          anaemiaDiagnosed: false,
          ironFolateGiven: false,
          itnGiven: false,
        },
      });
    }

    const visitCount = await tx.aNCVisit.count({ where: { bookingId: booking.id } });
    return tx.aNCVisit.create({
      data: {
        bookingId: booking.id,
        attendanceId: attendance.id,
        visitNumber: visitCount + 1,
        visitDate: attendance.dateTime,
        recordedById: userId,
        iptpGiven: false,
        ttGiven: false,
        ironGiven: false,
        folateGiven: false,
        calciumGiven: false,
        malariaTestDone: false,
        malariaTreatmentGiven: false,
        dangerSignsPresent: false,
        referralMade: false,
        oedema: false,
        dangerSignsList: [],
      },
    });
  }

  /**
   * Reject impossible or clearly malformed measurements without applying adult-only
   * clinical thresholds to children or newborns. Units are metric and temperature is °C.
   */
  private validateClinicalVitalValues(data: Record<string, any>) {
    const ranges: Record<string, { min: number; max: number; label: string }> = {
      temperature: { min: 25, max: 45, label: 'Temperature must be recorded in °C between 25 and 45' },
      pulse: { min: 1, max: 300, label: 'Pulse must be between 1 and 300 beats/minute' },
      respiration: { min: 1, max: 100, label: 'Respiratory rate must be between 1 and 100 breaths/minute' },
      spo2: { min: 1, max: 100, label: 'SpO₂ must be between 1 and 100 percent' },
      weight: { min: 0.1, max: 500, label: 'Weight must be recorded in kilograms between 0.1 and 500' },
      height: { min: 10, max: 300, label: 'Height/length must be recorded in centimetres between 10 and 300' },
      muac: { min: 1, max: 80, label: 'MUAC must be recorded in centimetres between 1 and 80' },
      fetalHeartRate: { min: 60, max: 200, label: 'Fetal heart rate must be between 60 and 200 beats/minute' },
      fundalHeight: { min: 0, max: 60, label: 'Fundal height must be between 0 and 60 cm' },
    };
    for (const [field, range] of Object.entries(ranges)) {
      const value = data[field];
      if (value === undefined || value === null || value === '') continue;
      const number = Number(value);
      if (!Number.isFinite(number) || number < range.min || number > range.max) {
        throw new ValidationError(range.label);
      }
    }
    if (data.bloodPressure !== undefined && data.bloodPressure !== null && String(data.bloodPressure).trim() !== '') {
      const value = String(data.bloodPressure).trim();
      const match = value.match(/^(\d{2,3})\s*\/\s*(\d{2,3})(?:\s*mmhg)?$/i);
      if (!match) throw new ValidationError('Blood pressure must use systolic/diastolic format, for example 120/80');
      const systolic = Number(match[1]);
      const diastolic = Number(match[2]);
      if (systolic < 30 || systolic > 300 || diastolic < 20 || diastolic > 200 || diastolic >= systolic) {
        throw new ValidationError('Blood pressure values are outside plausible limits; verify systolic/diastolic readings');
      }
    }
  }

  async addVitals(encounterId: string, data: AddVitalsDTO, userId: string) {
    this.validateClinicalVitalValues(data as Record<string, any>);
    const actorId = await this.requireActorId(userId);
    const {
      fetalHeartRate,
      fundalHeight,
      presentingPart,
      fetalMovement,
      oedema,
    } = data;
    // Never forward client-supplied identifiers, ownership links, or timestamps to Prisma.
    // The encounter and patient links are assigned from the locked, validated encounter.
    const vitalsData: Record<string, unknown> = {};
    for (const key of ['bloodPressure', 'temperature', 'pulse', 'respiration', 'spo2', 'weight', 'height', 'muac', 'notes']) {
      if (data[key as keyof AddVitalsDTO] !== undefined) {
        vitalsData[key] = data[key as keyof AddVitalsDTO];
      }
    }
    // BMI is derived on the server so every entry path (including nursing and
    // quick-entry screens) stores the same value without relying on the client.
    const calculatedBMI = calculateVitalsBMI(data.weight, data.height);
    if (calculatedBMI !== null) vitalsData.bmi = calculatedBMI;
    const hasAntenatalData =
      fetalHeartRate !== undefined ||
      fundalHeight !== undefined ||
      Boolean(presentingPart?.trim()) ||
      fetalMovement !== undefined ||
      oedema !== undefined;
    if (Object.keys(vitalsData).length === 0 && !hasAntenatalData) {
      throw new ValidationError('No editable vital-sign fields supplied');
    }

    return this.prisma.$transaction(async (tx) => {
      // Lock and validate the encounter just like vitals edits/deletions. This prevents
      // new observations from being appended after discharge or clinical finalization.
      const attendance = await this.requireUnfinalizedClinicalEncounter(encounterId, tx);
      // Vital signs are charted against a registered patient; a counter ticket has none.
      if (!attendance.patientId) throw new ValidationError('Vital signs need a registered patient. Register this counter customer first.');

      if (hasAntenatalData && attendance.attendanceType !== 'antenatal') {
        throw new ValidationError('Antenatal assessment fields can only be saved for an antenatal visit');
      }

      const savedVitals = await tx.vitals.create({
        data: {
          ...vitalsData,
          attendanceId: attendance.id,
          patientId: attendance.patientId,
          recordedById: actorId,
          recordedAt: new Date(),
        },
        include: { User: { select: { fullName: true } } },
      });

      await appendClinicalRecordAudit(tx, actorId, 'Vitals', savedVitals.id, 'create', undefined, {
        id: savedVitals.id, attendanceId: encounterId, recordedAt: savedVitals.recordedAt,
        recordedFields: [
          ...Object.keys(vitalsData),
          ...(fetalHeartRate !== undefined ? ['fetalHeartRate'] : []),
          ...(fundalHeight !== undefined ? ['fundalHeight'] : []),
          ...(presentingPart !== undefined ? ['presentingPart'] : []),
          ...(fetalMovement !== undefined ? ['fetalMovement'] : []),
          ...(oedema !== undefined ? ['oedema'] : []),
        ],
        antenatalAssessmentIncluded: hasAntenatalData,
      }, { workflow: 'vitals_recorded', clinicalValuesOmitted: true });

      if (hasAntenatalData) {
        const ancVisit = await this.getOrCreateANCVisit(tx, attendance, actorId);
        await tx.aNCVisit.update({
          where: { id: ancVisit.id },
          data: {
            ...(fetalHeartRate !== undefined && { fetalHeartRate }),
            ...(fundalHeight !== undefined && { fundalHeight: Math.round(fundalHeight) }),
            ...(presentingPart !== undefined && { presentation: presentingPart.trim() || null }),
            ...(fetalMovement !== undefined && { fetalMovements: fetalMovement }),
            ...(oedema !== undefined && { oedema }),
            ...(vitalsData.weight !== undefined && { weight: vitalsData.weight }),
            ...(vitalsData.bloodPressure !== undefined && { bloodPressure: vitalsData.bloodPressure }),
          },
        });
      }

      return savedVitals;
    });
  }

  async updateVitals(vitalsId: string, data: any, userId?: string) {
    const actorId = userId ? await this.requireActorId(userId) : undefined;
    this.validateClinicalVitalValues(data as Record<string, any>);
    const {
      fetalHeartRate,
      fundalHeight,
      presentingPart,
      fetalMovement,
      oedema,
    } = data;
    // Allow only measured vitals and notes to be edited. Never pass the full
    // client object into Prisma, where IDs, links, recorder and timestamps live.
    const vitalsData: any = {};
    for (const key of ['bloodPressure', 'temperature', 'pulse', 'respiration', 'spo2', 'weight', 'height', 'muac', 'notes']) {
      if (data[key] !== undefined) vitalsData[key] = data[key];
    }
    const hasAntenatalData =
      fetalHeartRate !== undefined ||
      fundalHeight !== undefined ||
      presentingPart !== undefined ||
      fetalMovement !== undefined ||
      oedema !== undefined;

    if (Object.keys(vitalsData).length === 0 && !hasAntenatalData) {
      throw new ValidationError('No editable vital-sign fields supplied');
    }

    const numericRanges: Record<string, [number, number]> = {
      temperature: [25, 45],
      pulse: [0, 300],
      respiration: [0, 100],
      spo2: [0, 100],
      weight: [0, 500],
      height: [0, 300],
      muac: [0, 100],
    };
    for (const [key, value] of Object.entries(vitalsData)) {
      if (value === null || value === undefined || key === 'notes' || key === 'bloodPressure') continue;
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new ValidationError(`${key} must be a valid number`);
      }
      const range = numericRanges[key];
      if (range && (value < range[0] || value > range[1])) {
        throw new ValidationError(`${key} must be between ${range[0]} and ${range[1]}`);
      }
      if (key === 'pulse' || key === 'respiration') {
        if (!Number.isInteger(value)) throw new ValidationError(`${key} must be a whole number`);
      }
    }
    if (fetalHeartRate !== undefined && fetalHeartRate !== null &&
      (typeof fetalHeartRate !== 'number' || !Number.isFinite(fetalHeartRate) || fetalHeartRate < 0 || fetalHeartRate > 300)) {
      throw new ValidationError('Fetal heart rate must be between 0 and 300');
    }
    if (fundalHeight !== undefined && fundalHeight !== null &&
      (typeof fundalHeight !== 'number' || !Number.isFinite(fundalHeight) || fundalHeight < 0 || fundalHeight > 100)) {
      throw new ValidationError('Fundal height must be between 0 and 100');
    }
    if (fetalMovement !== undefined && typeof fetalMovement !== 'boolean') {
      throw new ValidationError('Fetal movement must be recorded as true or false');
    }
    if (oedema !== undefined && typeof oedema !== 'boolean') {
      throw new ValidationError('Oedema must be recorded as true or false');
    }
    if (presentingPart !== undefined && presentingPart !== null && typeof presentingPart !== 'string') {
      throw new ValidationError('Presenting part must be text');
    }

    return this.prisma.$transaction(async (tx) => {
      const existingVitals = await tx.vitals.findUnique({
        where: { id: vitalsId },
        select: {
          id: true, attendanceId: true, recordedById: true, recordedAt: true,
          bloodPressure: true, temperature: true, pulse: true, respiration: true,
          spo2: true, weight: true, height: true, bmi: true, muac: true,
        },
      });
      if (!existingVitals) throw new NotFoundError('Vitals', vitalsId);

      // Recalculate whenever either measurement changes, using the unchanged
      // counterpart from the persisted observation. Never trust a client BMI.
      if (data.weight !== undefined || data.height !== undefined) {
        const weight = data.weight !== undefined ? data.weight : existingVitals.weight;
        const height = data.height !== undefined ? data.height : existingVitals.height;
        vitalsData.bmi = calculateVitalsBMI(weight, height);
      }

      const attendance = await this.requireUnfinalizedClinicalEncounter(existingVitals.attendanceId, tx);
      if (hasAntenatalData && attendance.attendanceType !== 'antenatal') {
        throw new ValidationError('Antenatal assessment fields can only be saved for an antenatal visit');
      }

      const updatedVitals = await tx.vitals.update({
        where: { id: vitalsId },
        data: vitalsData,
      });

      if (hasAntenatalData) {
        const ancVisit = await this.getOrCreateANCVisit(tx, attendance, existingVitals.recordedById);
        await tx.aNCVisit.update({
          where: { id: ancVisit.id },
          data: {
            ...(fetalHeartRate !== undefined && { fetalHeartRate }),
            ...(fundalHeight !== undefined && { fundalHeight: Math.round(fundalHeight) }),
            ...(presentingPart !== undefined && { presentation: presentingPart.trim() || null }),
            ...(fetalMovement !== undefined && { fetalMovements: fetalMovement }),
            ...(oedema !== undefined && { oedema }),
            ...(vitalsData.weight !== undefined && { weight: vitalsData.weight }),
            ...(vitalsData.bloodPressure !== undefined && { bloodPressure: vitalsData.bloodPressure }),
          },
        });
      }

      await appendClinicalRecordAudit(tx, actorId, 'Vitals', vitalsId, 'update', {
        id: vitalsId, recordedAt: existingVitals.recordedAt,
        recordedFields: [
          ...Object.keys(vitalsData),
          ...(fetalHeartRate !== undefined ? ['fetalHeartRate'] : []),
          ...(fundalHeight !== undefined ? ['fundalHeight'] : []),
          ...(presentingPart !== undefined ? ['presentingPart'] : []),
          ...(fetalMovement !== undefined ? ['fetalMovement'] : []),
          ...(oedema !== undefined ? ['oedema'] : []),
        ],
      }, {
        id: vitalsId, recordedAt: updatedVitals.recordedAt,
        recordedFields: [
          ...Object.keys(vitalsData),
          ...(fetalHeartRate !== undefined ? ['fetalHeartRate'] : []),
          ...(fundalHeight !== undefined ? ['fundalHeight'] : []),
          ...(presentingPart !== undefined ? ['presentingPart'] : []),
          ...(fetalMovement !== undefined ? ['fetalMovement'] : []),
          ...(oedema !== undefined ? ['oedema'] : []),
        ],
      }, { workflow: 'vitals_amended', clinicalValuesOmitted: true });
      return updatedVitals;
    });
  }

  async deleteVitals(vitalsId: string, userId?: string) {
    const actorId = userId ? await this.requireActorId(userId) : undefined;
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.vitals.findUnique({
        where: { id: vitalsId },
        select: {
          id: true, attendanceId: true, recordedAt: true,
          bloodPressure: true, temperature: true, pulse: true, respiration: true,
          spo2: true, weight: true, height: true, bmi: true, muac: true,
        },
      });
      if (!existing) throw new NotFoundError('Vitals', vitalsId);
      await this.requireUnfinalizedClinicalEncounter(existing.attendanceId, tx);
      const result = await tx.vitals.deleteMany({
        where: { id: vitalsId, attendanceId: existing.attendanceId },
      });
      if (result.count !== 1) throw new ConflictError('Vitals changed; refresh and try again');
      await appendClinicalRecordAudit(tx, actorId, 'Vitals', vitalsId, 'delete', {
        id: existing.id, attendanceId: existing.attendanceId, recordedAt: existing.recordedAt,
        recordedFields: ['bloodPressure', 'temperature', 'pulse', 'respiration', 'spo2', 'weight', 'height', 'bmi', 'muac']
          .filter((field) => (existing as any)[field] !== null && (existing as any)[field] !== undefined),
      }, undefined, { workflow: 'vitals_deleted', clinicalValuesOmitted: true });
      return { id: vitalsId, deleted: true };
    });
  }

  async addPrescription(encounterId: string, data: AddPrescriptionDTO, userId: string) {
    const actorId = await this.requireActorId(userId);
    const encounter = await this.prisma.attendance.findUnique({
      where: { id: encounterId },
      select: { id: true, patientId: true, providerId: true, paymentMode: true, insuranceProviderId: true, status: true, finalizedAt: true },
    });
    if (!encounter) throw new NotFoundError('Encounter', encounterId);
    if (['discharged', 'referred', 'absconded', 'completed', 'cancelled'].includes(encounter.status)) {
      throw new ConflictError('Prescriptions cannot be added to a closed encounter');
    }
    // New prescriptions are separate orders and may be added while the attendance is open,
    // even after the consultation note has been signed. Editing signed note content remains locked.
    // A claim is filed in a named patient's name, so a counter ticket can only be self-pay.
    if (!encounter.patientId && (encounter.paymentMode === 'nhis' || encounter.insuranceProviderId)) {
      throw new ValidationError('An NHIS or insurance prescription needs a registered patient; a counter customer pays cash.');
    }

    // Catch incomplete or impossible prescriptions before creating a medication
    // record or generating its medication-administration schedule.
    for (const [field, value] of Object.entries({
      dosage: data.dosage,
      frequency: data.frequency,
      duration: data.duration,
    })) {
      if (typeof value !== 'string' || !value.trim()) {
        throw new ValidationError(`${field[0].toUpperCase() + field.slice(1)} is required for a prescription`);
      }
    }
    const quantity = data.quantity === undefined ? 1 : Number(data.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
      throw new ValidationError('Prescription quantity must be a whole number between 1 and 10000');
    }
    if (data.route !== undefined && !String(data.route).trim()) {
      throw new ValidationError('Route must be provided as a meaningful value or omitted');
    }

    const stockItem = await this.prisma.stockItem.findUnique({ where: { id: data.stockItemId } });
    if (!stockItem) throw new NotFoundError('Stock item', data.stockItemId);

    let prescribingUserId = actorId;

    // Apply payer-specific coverage and prescribing-level rules only to NHIS
    // encounters. Cash and private-insurance prescriptions remain unaffected.
    if (encounter.paymentMode === 'nhis') {
      let payer = encounter.insuranceProviderId
        ? await this.prisma.insuranceProvider.findUnique({
            where: { id: encounter.insuranceProviderId },
            select: { id: true, type: true, isActive: true },
          })
        : null;

      if (!payer) {
        const activeNHISPayers = await this.prisma.insuranceProvider.findMany({
          where: { type: 'nhis', isActive: true },
          orderBy: { name: 'asc' },
          take: 2,
          select: { id: true, type: true, isActive: true },
        });
        const selectedPayer = activeNHISPayers[0];
        if (activeNHISPayers.length !== 1 || !selectedPayer) {
          throw new ValidationError(
            'Select the correct active NHIS insurance provider on this attendance before prescribing NHIS-covered medicine.',
          );
        }
        payer = selectedPayer;
      }
      if (!payer) {
        throw new ValidationError('No active NHIS insurance provider is configured for this attendance.');
      }

      if (!payer.isActive || payer.type !== 'nhis') {
        throw new ValidationError('An NHIS attendance must reference an active NHIS insurance provider.');
      }

      const payerRule = await this.prisma.stockItemPayerRule.findUnique({
        where: {
          stockItemId_insuranceProviderId: {
            stockItemId: stockItem.id,
            insuranceProviderId: payer.id,
          },
        },
        select: {
          isCovered: true,
          prescribingLevel: true,
          effectiveFrom: true,
          effectiveTo: true,
        },
      });

      // Clinical prescribing must not be restricted by NHIS reimbursement policy.
      // Only enforce NHIS-specific prescribing levels when there is a verified,
      // currently effective covered-medicine rule. Uncovered, unlisted, or expired
      // medicines may still be prescribed for patient care; claim generation decides
      // separately whether a dispensed medicine is eligible for NHIA reimbursement.
      const now = new Date();
      const hasActiveCoverageRule = payerRule?.isCovered === true &&
        (!payerRule.effectiveFrom || payerRule.effectiveFrom <= now) &&
        (!payerRule.effectiveTo || payerRule.effectiveTo >= now);

      if (hasActiveCoverageRule) {
        const hospital = await this.prisma.hospital.findFirst({
          where: { isActive: true },
          orderBy: { createdAt: 'asc' },
          select: { nhisFacilityType: true },
        });
        if (!hospital) {
          throw new ValidationError('Configure the active hospital NHIS facility type before prescribing NHIS-covered medicines.');
        }

        const actor = await this.prisma.user.findUnique({
          where: { id: actorId },
          select: { id: true, role: true, licenseNumber: true, specialization: true, isActive: true },
        });
        if (!actor || !actor.isActive) {
          throw new UnauthorizedError('Your account is inactive. Please sign in again.');
        }

        // The active administrator account is permitted to perform and be
        // recorded as the NHIS prescriber in this HMS; no clinician assignment
        // is required for administrator workflow access.
        const prescriber = resolveNHISPrescriber(actor, null);
        prescribingUserId = prescriber.id;

        let hasDoctorAtFacility: boolean | undefined;
        if (hospital.nhisFacilityType === 'Health_Center' &&
            ['B1', 'B2'].includes(String(payerRule?.prescribingLevel ?? '').trim().toUpperCase())) {
          hasDoctorAtFacility = (await this.prisma.user.count({
            where: { role: 'doctor', isActive: true },
          })) > 0;
        }

        validateNHISPrescribingLevel({
          level: payerRule?.prescribingLevel,
          facilityType: hospital.nhisFacilityType,
          prescriber,
          hasDoctorAtFacility,
        });
      }
    }

    if (!data.serviceCatalogId) throw new ValidationError('A medication service is required');
    const service = await this.prisma.serviceCatalog.findUnique({ where: { id: data.serviceCatalogId } });
    if (!service || service.serviceType !== 'medication') {
      throw new NotFoundError('Medication service', data.serviceCatalogId);
    }

    // Parse the MAR schedule before writing anything: an unsupported frequency or
    // duration must not leave a prescription behind without its administration plan.
    const prescribedAt = new Date();
    const schedule = this.marService.parseSchedule(data.frequency, data.duration, prescribedAt);
    const doseMatch = String(data.dosage).trim().match(/^([0-9]+(?:\.[0-9]+)?)\s*(mcg|μg|ug|mg|g|ml|mL|iu|units?)$/i);
    const doseAmount = doseMatch ? new Prisma.Decimal(doseMatch[1]) : null;
    const doseUnit = doseMatch ? (doseMatch[2].toLowerCase() === 'μg' || doseMatch[2].toLowerCase() === 'ug' ? 'mcg' : doseMatch[2].toLowerCase()) : null;
    const frequencyText = String(data.frequency).trim().toLowerCase();
    const frequencyAliases: Record<string, string> = {
      once: 'OD', od: 'OD', 'once daily': 'OD', daily: 'OD',
      bd: 'BD', bid: 'BD', 'twice daily': 'BD',
      tds: 'TDS', tid: 'TDS', 'three times daily': 'TDS',
      qid: 'QID', qds: 'QID', 'four times daily': 'QID',
      stat: 'STAT', prn: 'PRN', sos: 'PRN', 'as needed': 'PRN',
      nocte: 'NOCTE', mane: 'MANE',
    };
    const frequencyCode = frequencyAliases[frequencyText] ??
      (/^(?:q\s*\d+\s*h|every\s+\d+\s*hours?)$/.test(frequencyText) ? 'INTERVAL' : null);
    const intervalMatch = frequencyText.match(/^(?:q\s*|every\s+)(\d+)\s*h(?:ours?)?$/);
    const frequencyIntervalHours = intervalMatch ? Number(intervalMatch[1]) : schedule.intervalHours;
    const durationMatch = String(data.duration).trim().match(/^([0-9]+)\s*(hours?|hrs?|h|days?|d|weeks?|wks?)$/i);
    const durationValue = durationMatch ? Number(durationMatch[1]) : null;
    const durationUnit = durationMatch
      ? (/^h|hour|hr/i.test(durationMatch[2]) ? 'hours' : /^w/i.test(durationMatch[2]) ? 'weeks' : 'days')
      : null;
    if (frequencyCode === 'PRN' && !data.prnIndication?.trim()) {
      throw new ValidationError('An indication is required for PRN medication');
    }
    if (frequencyCode === 'PRN' && data.prnMaxDosesPerDay != null &&
        (!Number.isInteger(Number(data.prnMaxDosesPerDay)) || Number(data.prnMaxDosesPerDay) < 1 || Number(data.prnMaxDosesPerDay) > 24)) {
      throw new ValidationError('PRN maximum doses per day must be between 1 and 24');
    }
    if (frequencyCode === 'PRN' && data.prnMinimumIntervalHours != null &&
        (!Number.isInteger(Number(data.prnMinimumIntervalHours)) || Number(data.prnMinimumIntervalHours) < 1 || Number(data.prnMinimumIntervalHours) > 24)) {
      throw new ValidationError('PRN minimum interval must be between 1 and 24 hours');
    }

    // Keep the prescription and its medication-administration schedule atomic. If
    // dose creation fails, the prescription itself must roll back as well.
    const medication = await this.prisma.$transaction(async (tx) => {
      await this.requireOpenEncounter(encounterId, tx);
      const created = await tx.medication.create({
        data: {
          attendanceId: encounterId,
          stockItemId: data.stockItemId,
          serviceCatalogId: data.serviceCatalogId,
          name: stockItem.name,
          dosage: data.dosage,
          frequency: data.frequency,
          duration: data.duration,
          route: data.route,
          instructions: data.instructions,
          doseAmount,
          doseUnit,
          frequencyCode,
          frequencyIntervalHours: frequencyCode === 'INTERVAL' ? frequencyIntervalHours : null,
          durationValue,
          durationUnit,
          quantityUnit: stockItem.unitOfMeasure || null,
          prnIndication: data.prnIndication?.trim() || null,
          prnMaxDosesPerDay: data.prnMaxDosesPerDay ?? null,
          prnMinimumIntervalHours: data.prnMinimumIntervalHours ?? null,
          quantity,
          status: 'prescribed',
          prescribedById: encounter.paymentMode === 'nhis' ? prescribingUserId : actorId,
          prescribedAt,
        },
        include: {
          StockItem: { select: { id: true, name: true, currentStock: true, unitOfMeasure: true } },
        },
      });

      const rows = Array.from({ length: schedule.requiredDoses }, (_, index) => ({
        medicationId: created.id,
        doseNumber: index + 1,
        scheduledAt: new Date(schedule.firstDoseAt.getTime() + index * schedule.intervalHours * 3_600_000),
        status: 'scheduled' as const,
        dose: created.dosage,
        route: created.route,
        doseAmount: created.doseAmount,
        doseUnit: created.doseUnit,
      }));
      if (rows.length > 0) await tx.medicationDose.createMany({ data: rows });
      await appendClinicalRecordAudit(tx, actorId, 'Medication', created.id, 'create', undefined, {
        id: created.id, attendanceId: encounterId, status: created.status,
        quantity: created.quantity, prescribedAt: created.prescribedAt,
        doseScheduleCount: rows.length,
      }, { workflow: 'prescription_created', prescriptionTextOmitted: true });
      return created;
    });

    return medication;
  }

  // Persist the moment a pharmacist begins preparing a prescription. This is a task event,
  // not a stock movement; stock is still deducted only by the guarded dispense transaction.
  async startMedicationDispensing(encounterId: string, medicationId: string, userId: string) {
    const actorId = await this.requireActorId(userId);
    return this.prisma.$transaction(async (tx) => {
      const encounter = await tx.attendance.findUnique({ where: { id: encounterId }, select: { id: true, status: true } });
      if (!encounter) throw new NotFoundError('Encounter', encounterId);
      if (['discharged', 'referred', 'absconded', 'completed', 'cancelled'].includes(encounter.status)) {
        throw new ConflictError('Dispensing cannot be started for a closed encounter');
      }
      const medication = await tx.medication.findUnique({ where: { id: medicationId } });
      if (!medication || medication.attendanceId !== encounterId) throw new NotFoundError('Medication', medicationId);
      if (medication.status !== 'prescribed') throw new ConflictError('Only a prescribed medication can be started for dispensing');
      if (medication.dispensingStartedAt) return medication;
      const startedAt = new Date();
      const changed = await tx.medication.updateMany({
        where: { id: medicationId, attendanceId: encounterId, status: 'prescribed', dispensingStartedAt: null },
        data: { dispensingStartedAt: startedAt, dispensingStartedById: actorId },
      });
      if (changed.count !== 1) throw new ConflictError('This prescription was changed by another user; refresh the dispensing list');
      const updated = await tx.medication.findUnique({ where: { id: medicationId } });
      if (!updated) throw new NotFoundError('Medication', medicationId);
      await appendClinicalRecordAudit(tx, actorId, 'Medication', medicationId, 'update',
        { status: 'prescribed', dispensingStartedAt: null },
        { status: 'prescribed', dispensingStartedAt: startedAt, dispensingStartedById: actorId },
        { workflow: 'medication_dispensing_started' });
      return updated;
    });
  }

  // ✅ PRODUCTION FIX: Dispensing must deduct stock safely using a transaction
  async dispenseMedication(encounterId: string, medicationId: string, quantity: number, userId: string, batchNumber?: string, expiryDate?: Date) {
    // Keep the legacy repository entry point on the same guarded inventory path.
    return this.updateMedication(encounterId, medicationId, {
      status: 'dispensed', quantity, batchNumber, expiryDate,
    }, userId);
  }

  // Generic medication update: handles dispensing (atomic stock deduction, guarded
  // against double-deduction) and administration recording in one place.
  /**
   * Generic medication update.
   *
   * - When status becomes 'dispensed': atomically deduct stock, log the
   *   transaction. Idempotent against double-dispense.
   * - When status becomes 'administered': record the administration on
   *   the currently due MedicationDose row.
   */
  /**
   * Resolve the stock issue linked to a dispensed prescription. New transactions
   * carry medicationId. For legacy rows, link only when encounter, item, user,
   * timestamp and uniqueness identify exactly one sale; never guess between orders.
   */
  private async requirePharmacyCorrectionRole(tx: any, actorId: string) {
    const actor = await tx.user.findUnique({ where: { id: actorId }, select: { role: true } });
    if (!['admin', 'super_admin', 'pharmacist'].includes(String(actor?.role || '').toLowerCase())) {
      throw new ConflictError('Only pharmacy staff or administrators can correct stock after dispensing.');
    }
  }

  private async getMedicationStockMovements(tx: any, medication: any) {
    let movements = await tx.stockTransaction.findMany({
      where: { medicationId: medication.id },
      orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
    });
    if (!movements.some((movement: any) => movement.transactionType === 'sale')) {
      if (!medication.stockItemId || !medication.dispensedAt || !medication.dispensedById) {
        throw new ConflictError('The original stock issue cannot be identified safely; ask an administrator to reconcile this dispensing record.');
      }
      const dispensedAt = new Date(medication.dispensedAt);
      const candidates = await tx.stockTransaction.findMany({
        where: {
          stockItemId: medication.stockItemId,
          transactionType: 'sale',
          reference: `Encounter ${medication.attendanceId}`,
          performedBy: medication.dispensedById,
          transactionDate: {
            gte: new Date(dispensedAt.getTime() - 120000),
            lte: new Date(dispensedAt.getTime() + 120000),
          },
        },
        orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
      });
      const unlinked = candidates.filter((movement: any) => !movement.medicationId);
      if (unlinked.length !== 1) {
        throw new ConflictError('This older dispensing record has no unique stock transaction match. Reconcile the stock ledger before editing or deleting it.');
      }
      const linked = await tx.stockTransaction.update({
        where: { id: unlinked[0].id },
        data: { medicationId: medication.id },
      });
      movements = [...movements, linked].sort((a: any, b: any) =>
        new Date(a.transactionDate).getTime() - new Date(b.transactionDate).getTime());
    }
    return movements;
  }

  /**
   * Apply a dispensed-quantity correction to both stock ledgers and the batch
   * ledger. Decreases require explicit confirmation that the physical medicine
   * has been returned unopened and is safe to put back into usable stock.
   */
  private async correctDispensedMedicationStock(
    tx: any,
    medication: any,
    nextQuantity: number,
    actorId: string,
    returnConfirmed: boolean,
    returnReason?: string,
  ) {
    const previousQuantity = Number(medication.dispensedQuantity ?? medication.quantity ?? 1);
    const delta = nextQuantity - previousQuantity;
    if (!delta) return;
    const movements = await this.getMedicationStockMovements(tx, medication);
    const originalSale = movements.find((movement: any) => movement.transactionType === 'sale');
    const stockItemId = medication.stockItemId;
    const departmentId = originalSale?.departmentId;
    if (!originalSale || !stockItemId || !departmentId) {
      throw new ConflictError('The original issuing department or stock transaction is missing; reconcile the dispensing record before changing its quantity.');
    }

    const batchLedger: Array<{ batchId: string; batchNumber: string; quantity: number; expiryDate: Date; costPrice: string }> = [];
    let netIssued = 0;
    for (const movement of movements) {
      const direction = movement.transactionType === 'sale'
        ? 'out'
        : movement.transactionType === 'adjustment'
          ? movement.adjustmentDirection
          : null;
      if (direction !== 'out' && direction !== 'in') continue;
      netIssued += direction === 'out' ? Number(movement.quantity) : -Number(movement.quantity);
      const allocations = Array.isArray(movement.batchAllocations) ? movement.batchAllocations : [];
      if (direction === 'out') {
        for (const allocation of allocations) {
          batchLedger.push({
            batchId: String(allocation.batchId),
            batchNumber: String(allocation.batchNumber || ''),
            quantity: Number(allocation.quantity),
            expiryDate: new Date(allocation.expiryDate),
            costPrice: String(allocation.costPrice ?? '0'),
          });
        }
      } else {
        for (const allocation of allocations) {
          let remaining = Number(allocation.quantity);
          for (let index = batchLedger.length - 1; index >= 0 && remaining > 0; index -= 1) {
            const issued = batchLedger[index];
            if (issued.batchId !== String(allocation.batchId) || issued.quantity <= 0) continue;
            const returned = Math.min(issued.quantity, remaining);
            issued.quantity -= returned;
            remaining -= returned;
          }
          if (remaining > 0) throw new ConflictError('The previous stock correction ledger is inconsistent; reconcile the batch history first.');
        }
      }
    }
    if (netIssued !== previousQuantity) {
      throw new ConflictError('The recorded stock movements do not match the dispensed quantity. Reconcile the stock ledger before changing this prescription.');
    }

    const adjustmentAllocations: Array<{ batchId: string; batchNumber: string; quantity: number; expiryDate: Date; costPrice: string }> = [];
    let balanceAfter: number;
    if (delta > 0) {
      const additional = delta;
      const batchCount = await tx.stockBatch.count({ where: { stockItemId } });
      const batches = batchCount > 0 ? await tx.stockBatch.findMany({
        where: {
          stockItemId, departmentId, wardId: null, isActive: true,
          expiryDate: { gte: startOfCurrentDay() }, quantity: { gt: 0 },
        },
        orderBy: [{ expiryDate: 'asc' }, { receivedDate: 'asc' }],
      }) : [];
      if (batchCount > 0) {
        const available = batches.reduce((sum: number, batch: any) => sum + Number(batch.quantity), 0);
        if (available < additional) {
          throw new ValidationError(`Insufficient usable batch stock for the quantity increase. Available: ${available}, requested: ${additional}`);
        }
        let remaining = additional;
        for (const batch of batches) {
          if (remaining <= 0) break;
          const move = Math.min(Number(batch.quantity), remaining);
          const changed = await tx.stockBatch.updateMany({
            where: { id: batch.id, departmentId, wardId: null, isActive: true, expiryDate: { gte: startOfCurrentDay() }, quantity: { gte: move } },
            data: { quantity: { decrement: move } },
          });
          if (changed.count !== 1) throw new ConflictError('Batch stock changed during the quantity correction; retry the operation.');
          adjustmentAllocations.push({
            batchId: batch.id, batchNumber: batch.batchNumber, quantity: move,
            expiryDate: batch.expiryDate, costPrice: String(batch.costPrice),
          });
          remaining -= move;
        }
      }
      const departmentBalance = await decreaseDepartmentStockBalance(tx, stockItemId, departmentId, additional);
      const stockChanged = await tx.stockItem.updateMany({
        where: { id: stockItemId, currentStock: { gte: additional } },
        data: { currentStock: { decrement: additional } },
      });
      if (stockChanged.count !== 1) throw new ValidationError('Insufficient hospital-wide stock for the quantity increase.');
      balanceAfter = Number(departmentBalance.quantity);
    } else {
      if (!returnConfirmed || !String(returnReason || '').trim()) {
        throw new ValidationError('Confirm that the physical medicine has been returned unopened and provide a reason before reducing the dispensed quantity.');
      }
      let remaining = Math.abs(delta);
      const batchAvailable = batchLedger.reduce((sum, allocation) => sum + Math.max(0, allocation.quantity), 0);
      for (let index = batchLedger.length - 1; index >= 0 && remaining > 0; index -= 1) {
        const issued = batchLedger[index];
        if (issued.quantity <= 0) continue;
        const move = Math.min(issued.quantity, remaining);
        const batch = await tx.stockBatch.findUnique({ where: { id: issued.batchId } });
        if (!batch || !batch.isActive || new Date(batch.expiryDate) < startOfCurrentDay()) {
          throw new ConflictError(`Batch ${issued.batchNumber || issued.batchId} is inactive, missing or expired and cannot be returned to usable stock.`);
        }
        const changed = await tx.stockBatch.updateMany({
          where: { id: issued.batchId, stockItemId, departmentId, wardId: null, isActive: true },
          data: { quantity: { increment: move } },
        });
        if (changed.count !== 1) throw new ConflictError('A returned batch could not be restored to its original department.');
        adjustmentAllocations.push({
          batchId: issued.batchId, batchNumber: issued.batchNumber, quantity: move,
          expiryDate: issued.expiryDate, costPrice: issued.costPrice,
        });
        issued.quantity -= move;
        remaining -= move;
      }
      // Any remaining quantity came from unbatched stock. It is restored only
      // after the batch ledger has accounted for every batch-tracked unit.
      const unbatchedOutstanding = Math.max(0, netIssued - batchAvailable);
      if (remaining > unbatchedOutstanding) {
        throw new ConflictError('The requested return exceeds the quantity still recorded as issued. Reconcile the stock ledger first.');
      }
      const departmentBalance = await increaseDepartmentStockBalance(tx, stockItemId, departmentId, Math.abs(delta));
      await tx.stockItem.update({ where: { id: stockItemId }, data: { currentStock: { increment: Math.abs(delta) } } });
      balanceAfter = Number(departmentBalance.quantity);
    }

    const movement = await tx.stockTransaction.create({
      data: {
        stockItemId, medicationId: medication.id, transactionType: 'adjustment',
        quantity: Math.abs(delta), balanceAfter, performedBy: actorId, departmentId,
        reference: `Medication ${medication.id}`,
        notes: delta > 0
          ? 'Additional stock issued for dispensed medication quantity correction'
          : `Returned stock from dispensed medication quantity correction: ${String(returnReason || '').trim()}`,
        adjustmentDirection: delta > 0 ? 'out' : 'in',
        batchAllocations: adjustmentAllocations as any,
      },
    });
    await appendStockMovementAudit(tx, 'create', actorId, movement, undefined, {
      workflow: 'dispensed_medication_quantity_correction',
      direction: delta > 0 ? 'out' : 'in',
      reasonProvided: delta < 0,
    });
  }


  /**
   * Keep the medication's bill line in step with the actual quantity dispensed.
   * An increase re-opens the outstanding balance. A decrease refunds only money
   * traceably allocated to this medication; it never guesses which payment funded
   * an unallocated line.
   */
  private async adjustDispensedMedicationBill(
    tx: any,
    attendanceId: string,
    medicationId: string,
    previousDispensedQuantity: number,
    nextQuantity: number,
    actorId: string,
    reason?: string,
  ) {
    const line = await tx.billLineItem.findFirst({
      where: { sourceKey: `medication:${medicationId}`, isVoided: false },
      include: { bill: true },
    });
    if (!line || line.bill.attendanceId !== attendanceId) {
      return { amountAdded: 0, refundAmount: 0, outstandingAdded: 0 };
    }
    // Serialize quantity corrections with cashier payments and refunds on this bill.
    let bill = line.bill;
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`SELECT "id" FROM "Bill" WHERE "id" = ${line.billId} FOR UPDATE`;
      bill = await tx.bill.findUnique({ where: { id: line.billId } });
      if (!bill) throw new ConflictError('The linked medication bill no longer exists.');
    }
    if (bill.status === 'cancelled') {
      throw new ConflictError('The medication bill is cancelled; reconcile it before changing the dispensed quantity.');
    }
    const oldQuantity = Number(line.quantity);
    if (!Number.isSafeInteger(oldQuantity) || oldQuantity <= 0 ||
        !Number.isSafeInteger(previousDispensedQuantity) || previousDispensedQuantity <= 0) {
      throw new ConflictError('The medication bill line has an invalid quantity; reconcile the bill before correcting it.');
    }
    const nextBillQuantity = oldQuantity + (nextQuantity - previousDispensedQuantity);
    if (!Number.isSafeInteger(nextBillQuantity) || nextBillQuantity <= 0) {
      throw new ConflictError('The corrected quantity would make the medication bill line invalid.');
    }
    if (nextBillQuantity === oldQuantity) return { amountAdded: 0, refundAmount: 0, outstandingAdded: 0 };

    // Preserve the original billed unit economics (including payer allocation,
    // discount and tax) rather than looking up today's catalogue price.
    const scale = nextBillQuantity / oldQuantity;
    const money = (value: any) => roundMoney(Number(value ?? 0) * scale);
    const updatedLine = await tx.billLineItem.update({
      where: { id: line.id },
      data: {
        quantity: nextBillQuantity,
        lineTotal: money(line.lineTotal),
        vatAmount: money(line.vatAmount),
        patientPayableAmount: money(line.patientPayableAmount),
        insuranceCoveredAmount: money(line.insuranceCoveredAmount),
        discount: money(line.discount),
      },
    });

    const activeLines = await tx.billLineItem.findMany({
      where: { billId: line.billId, isVoided: false },
      select: {
        lineTotal: true, vatAmount: true, patientPayableAmount: true,
        insuranceCoveredAmount: true, pricingBasis: true,
      },
    });
    const asNumber = (value: any) => value == null ? 0 : Number(value.toString());
    const subtotal = roundMoney(activeLines.reduce((sum: number, item: any) => sum + asNumber(item.lineTotal), 0));
    const taxAmount = roundMoney(activeLines.reduce((sum: number, item: any) => sum + asNumber(item.vatAmount), 0));
    const insuranceCovered = roundMoney(activeLines.reduce((sum: number, item: any) => sum + asNumber(item.insuranceCoveredAmount), 0));
    const grossPatientLiability = roundMoney(activeLines.reduce((sum: number, item: any) => {
      const patientAmount = asNumber(item.patientPayableAmount);
      const insuranceAmount = asNumber(item.insuranceCoveredAmount);
      return sum + (item.pricingBasis === 'cash' && patientAmount === 0 && insuranceAmount === 0
        ? asNumber(item.lineTotal)
        : patientAmount);
    }, 0));
    const patientPayable = roundMoney(Math.max(0, grossPatientLiability - asNumber(bill.waiverAmount)) + taxAmount);
    const totalAmount = roundMoney(subtotal + taxAmount);
    const previousPatientPayable = asNumber(bill.patientPayable);
    const liabilityReduction = roundMoney(Math.max(0, previousPatientPayable - patientPayable));
    const paidBefore = asNumber(bill.paidAmount);
    let refundRemaining = liabilityReduction;
    let refundTotal = 0;
    const refundRows: any[] = [];

    if (refundRemaining > 0 && paidBefore > 0) {
      const payments = await tx.payment.findMany({
        where: {
          billId: line.billId,
          isVoided: false,
          allocations: { some: { billLineItemId: line.id } },
        },
        include: {
          refunds: { select: { amount: true } },
          allocations: { where: { billLineItemId: line.id }, select: { amount: true } },
        },
        orderBy: { transactionDate: 'asc' },
      });
      for (const payment of payments) {
        if (refundRemaining <= 0) break;
        const alreadyRefunded = (payment.refunds || []).reduce((sum: number, refund: any) => sum + asNumber(refund.amount), 0);
        const paymentRefundable = refundableAmount(asNumber(payment.amount), alreadyRefunded);
        const allocated = (payment.allocations || []).reduce((sum: number, allocation: any) => sum + asNumber(allocation.amount), 0);
        const netAllocation = asNumber(payment.amount) > 0
          ? roundMoney(allocated * Math.max(0, asNumber(payment.amount) - alreadyRefunded) / asNumber(payment.amount))
          : 0;
        const availableForThisLine = Math.min(paymentRefundable, netAllocation);
        const amount = roundMoney(Math.min(refundRemaining, availableForThisLine));
        if (amount <= 0) continue;
        const refund = await tx.refund.create({
          data: {
            refundNumber: getCounterService().nextRefundNumber(),
            billId: line.billId,
            paymentId: payment.id,
            amount,
            refundMethod: payment.paymentMethod,
            reference: null,
            reason: String(reason || 'Dispensed medication quantity reduced').trim(),
            processedById: actorId,
          },
        });
        refundRows.push({ refund, payment });
        refundTotal = roundMoney(refundTotal + amount);
        refundRemaining = roundMoney(refundRemaining - amount);
      }
    }

    const paidAfter = roundMoney(paidBefore - refundTotal);
    // If the reduced charge would leave an overpayment but no linked payment can
    // safely be refunded, roll the whole stock + billing correction back.
    if (paidAfter > patientPayable) {
      throw new ConflictError(
        'This medication has payment history that is not allocated to its bill line. The quantity cannot be reduced automatically until Accounts reconciles the payment allocation.',
      );
    }
    const balance = roundMoney(Math.max(0, patientPayable - paidAfter));
    const updatedBill = await tx.bill.update({
      where: { id: line.billId },
      data: {
        subtotal, taxAmount, totalAmount, insuranceCovered, patientPayable,
        paidAmount: paidAfter, balance,
        status: balance <= 0 ? 'paid' : paidAfter > 0 ? 'partial' : 'pending',
        updatedById: actorId,
      },
    });

    for (const row of refundRows) {
      await appendRefundFinancialAudit(tx, actorId, row.refund, bill, updatedBill, 'dispensed_medication_quantity_correction');
    }
    await appendStructuredFinancialAudit(
      tx, actorId, 'BillLineItem', updatedLine.id, 'update',
      {
        quantity: oldQuantity,
        lineTotal: asNumber(line.lineTotal),
        patientPayableAmount: asNumber(line.patientPayableAmount),
      },
      {
        quantity: nextBillQuantity,
        lineTotal: asNumber(updatedLine.lineTotal),
        patientPayableAmount: asNumber(updatedLine.patientPayableAmount),
      },
      { source: 'dispensed_medication_quantity_correction', medicationId },
    );

    if (typeof tx.bill.aggregate === 'function' && tx.attendance?.update) {
      const totals = await tx.bill.aggregate({
        where: { attendanceId, status: { not: 'cancelled' }, paymentMode: { notIn: ['private_insurance', 'corporate'] } },
        _sum: { totalAmount: true, paidAmount: true, balance: true },
      });
      await tx.attendance.update({
        where: { id: attendanceId },
        data: {
          totalBill: asNumber(totals._sum.totalAmount),
          paidAmount: asNumber(totals._sum.paidAmount),
          outstandingBalance: asNumber(totals._sum.balance),
        },
      });
    }

    const amountAdded = roundMoney(Math.max(0, patientPayable - previousPatientPayable));
    return {
      amountAdded,
      refundAmount: refundTotal,
      outstandingAdded: roundMoney(Math.max(0, balance - asNumber(bill.balance))),
    };
  }

  async updateMedication(encounterId: string, medicationId: string, data: any, userId: string) {
    const actorId = await this.requireActorId(userId);
    return this.prisma.$transaction(async (tx) => {
      // The legacy medication-status endpoint can also record an administered dose.
      // Recheck encounter state inside the write transaction so it cannot rely only
      // on the nursing service's earlier (out-of-transaction) check.
      if (data.status === 'dispensed' || data.status === 'administered') {
        const encounter = await tx.attendance.findUnique({
          where: { id: encounterId },
          select: { id: true, status: true, attendanceType: true },
        });
        if (!encounter) throw new NotFoundError('Encounter', encounterId);
        if (['discharged', 'referred', 'absconded', 'completed', 'cancelled'].includes(encounter.status)) {
          throw new ConflictError(
            data.status === 'dispensed'
              ? 'Medication cannot be dispensed for a closed encounter'
              : 'Medication administration is not allowed for a closed encounter',
          );
        }
      }

      // Query by the unique medication ID, then verify encounter ownership before
      // any stock or medication mutation. This also keeps repository test doubles
      // aligned with Prisma's unique-record lookup contract.
      const med = await tx.medication.findUnique({
        where: { id: medicationId },
        include: {
          StockItem: true,
          ServiceCatalog: { include: { pricing: { where: { isActive: true }, orderBy: { effectiveDate: 'desc' }, take: 1 } } },
          Attendance: { select: { paymentMode: true } },
        },
      });
      if (!med || med.attendanceId !== encounterId) throw new NotFoundError('Medication', medicationId);

      // Dispensing is a stock-changing, one-way transition. Never allow a generic
      // medication edit to reset a dispensed order to "prescribed", because that
      // would permit the same prescription to deduct stock a second time.
      if (data.status !== undefined && !['prescribed', 'dispensed', 'administered', 'cancelled'].includes(String(data.status))) {
        throw new ValidationError('Unsupported medication status');
      }
      if (med.status === 'cancelled' && data.status !== undefined && data.status !== 'cancelled') {
        throw new ConflictError('A cancelled medication cannot be reopened');
      }
      if (med.status === 'administered' && data.status !== undefined && data.status !== 'administered') {
        throw new ConflictError('An administered medication cannot be reset or cancelled through an ordinary status update; use the documented clinical correction workflow');
      }
      if (data.status === 'administered' && med.status !== 'dispensed' && med.status !== 'administered') {
        throw new ConflictError('Medication must be dispensed before administration can be recorded');
      }
      if (data.quantity !== undefined && (!Number.isSafeInteger(Number(data.quantity)) || Number(data.quantity) <= 0)) {
        throw new ValidationError('Medication quantity must be a positive whole number');
      }
      if (med.status === 'dispensed' && data.status !== undefined &&
          !['dispensed', 'administered'].includes(String(data.status))) {
        throw new ValidationError('A dispensed medication cannot be reset to a pre-dispensing status; use the documented clinical correction workflow');
      }

      const updateData: any = {};
      if (data.status !== undefined) updateData.status = data.status;
      if (data.notes !== undefined) updateData.notes = data.notes;
      const prescriptionFields = ['dosage', 'frequency', 'duration', 'route', 'instructions', 'doseAmount', 'doseUnit', 'frequencyCode', 'frequencyIntervalHours', 'durationValue', 'durationUnit', 'quantityUnit', 'prnIndication', 'prnMaxDosesPerDay', 'prnMinimumIntervalHours'];
      if (prescriptionFields.some((field) => data[field] !== undefined) || data.notes !== undefined) {
        await this.requireUnfinalizedClinicalEncounter(encounterId, tx);
      }
      if (med.dispensingStartedAt && prescriptionFields.some((field) => data[field] !== undefined)) {
        throw new ConflictError('A prescription cannot be edited after pharmacy dispensing has started; ask pharmacy to resolve the in-progress task first');
      }
      if (med.status !== 'prescribed' && prescriptionFields.some((field) => data[field] !== undefined)) {
        throw new ConflictError('Only an undispensed prescription can be edited; dispensed or administered medication requires a documented clinical correction workflow');
      }
      for (const field of prescriptionFields) if (data[field] !== undefined) updateData[field] = data[field];

      const isDispensing = data.status === 'dispensed' && med.status !== 'dispensed';
      let isDispensedQuantityCorrection = false;
      let financialAdjustment = { amountAdded: 0, refundAmount: 0, outstandingAdded: 0 };
      if (med.status === 'dispensed' && data.quantity !== undefined &&
          Number(data.quantity) !== Number(med.dispensedQuantity ?? med.quantity)) {
        if (med.administeredAt || await tx.medicationDose.count({ where: { medicationId, status: 'administered' } }) > 0) {
          throw new ConflictError('A medication with administered doses cannot have its dispensed quantity changed.');
        }
        await this.requireUnfinalizedClinicalEncounter(encounterId, tx);
        await this.requirePharmacyCorrectionRole(tx, actorId);
        await this.ensureClinicalOrderNotClaimed(tx, 'medicationId', medicationId);
        const nextQuantity = Number(data.quantity);
        // Claim the expected current quantity first. Concurrent correction requests
        // cannot both adjust the stock ledgers from the same previous quantity.
        const quantityClaim = await tx.medication.updateMany({
          where: {
            id: medicationId,
            attendanceId: encounterId,
            status: 'dispensed',
            dispensedQuantity: med.dispensedQuantity,
          },
          data: { dispensedQuantity: nextQuantity },
        });
        if (quantityClaim.count !== 1) {
          throw new ConflictError('The dispensed quantity was changed by another user. Refresh the visit before correcting it again.');
        }
        await this.correctDispensedMedicationStock(
          tx, med, nextQuantity, actorId, data.returnConfirmed === true, data.returnReason,
        );
        financialAdjustment = await this.adjustDispensedMedicationBill(
          tx, encounterId, medicationId,
          Number(med.dispensedQuantity ?? med.quantity ?? 1), nextQuantity, actorId, data.returnReason,
        );
        updateData.dispensedQuantity = nextQuantity;
        isDispensedQuantityCorrection = true;
      }

      if (isDispensing) {
        const qty = Number(data.quantity ?? med.quantity ?? 1);
        if (!Number.isSafeInteger(qty) || qty <= 0) {
          throw new ValidationError('Dispensed quantity must be a positive whole number');
        }
        if (med.status !== 'prescribed') {
          throw new ValidationError('Only prescribed medication can be dispensed');
        }
        if (!med.stockItemId || !med.StockItem) {
          throw new ValidationError('This medication is not linked to a stock item');
        }

        const dispensingUser = await tx.user.findUnique({
          where: { id: actorId }, select: { departmentId: true, role: true },
        });
        const isAdmin = ['admin', 'super_admin'].includes(String(dispensingUser?.role || '').toLowerCase());
        const counterAttendance = await tx.attendance.findUnique({
          where: { id: encounterId }, select: { attendanceType: true },
        });
        // Counter walk-ins are supplied from Pharmacy only. Do not use the
        // counter operator's department (which may be Accounts or Records), and
        // do not create a second counter stock pool.
        const isCounterTicket = counterAttendance?.attendanceType === 'walk_in';
        const pharmacyDepartment = isCounterTicket
          ? await tx.department.findFirst({
              where: { name: { equals: 'Pharmacy', mode: 'insensitive' }, isActive: true },
              select: { id: true },
            })
          : null;
        const departmentId = isCounterTicket
          ? pharmacyDepartment?.id
          : isAdmin
            ? (typeof data.issuingDepartmentId === 'string' ? data.issuingDepartmentId : null)
            : dispensingUser?.departmentId;
        if (!departmentId) {
          throw new ValidationError(isCounterTicket
            ? 'No active Pharmacy department is configured for counter dispensing'
            : isAdmin
              ? 'Select an issuing department before dispensing'
              : 'Assign the dispensing user to a pharmacy/issuing department before dispensing');
        }
        const issuingDepartment = await tx.department.findUnique({ where: { id: departmentId }, select: { id: true, isActive: true } });
        if (!issuingDepartment || issuingDepartment.isActive === false) throw new ValidationError('The selected issuing department is unavailable');

        const stockItem = med.StockItem;
        const activePricing = med.ServiceCatalog?.pricing?.[0];
        if (!activePricing) throw new ValidationError('No active selling price is configured for this medicine. Update its pricing before dispensing.');
        const priceField = med.Attendance?.paymentMode === 'nhis' && med.ServiceCatalog?.isNHISCovered === true ? 'nhisPrice' : 'cashPrice';
        const dispensedUnitPrice = Number(activePricing[priceField]);
        if (!Number.isFinite(dispensedUnitPrice) || dispensedUnitPrice < 0) {
          throw new ValidationError('The configured selling price for this payer is invalid.');
        }
        if (!stockItem.isActive) throw new ValidationError('Inactive stock items cannot be dispensed');
        if (!stockItem.isMedication) throw new ValidationError('The linked stock item is not configured as a medication');
        const batchCount = await tx.stockBatch.count({ where: { stockItemId: stockItem.id } });
        const batches = batchCount > 0 ? await tx.stockBatch.findMany({
          where: {
            stockItemId: stockItem.id, departmentId, wardId: null, isActive: true,
            expiryDate: { gte: startOfCurrentDay() }, quantity: { gt: 0 },
          },
          orderBy: [{ expiryDate: 'asc' }, { receivedDate: 'asc' }],
        }) : [];
        const batchAllocations: Array<{ batchId: string; batchNumber: string; quantity: number; expiryDate: Date; costPrice: string }> = [];
        if (batchCount > 0) {
          const available = batches.reduce((sum, batch) => sum + batch.quantity, 0);
          if (available < qty) {
            throw new ValidationError(`Insufficient usable batch stock in your department. Available: ${available}, requested: ${qty}`);
          }
          let remaining = qty;
          for (const batch of batches) {
            if (remaining <= 0) break;
            const move = Math.min(batch.quantity, remaining);
            const changed = await tx.stockBatch.updateMany({
              where: {
                id: batch.id, departmentId, wardId: null, isActive: true,
                expiryDate: { gte: startOfCurrentDay() }, quantity: { gte: move },
              },
              data: { quantity: { decrement: move } },
            });
            if (changed.count !== 1) throw new ConflictError('Batch stock changed during dispensing; please retry');
            batchAllocations.push({
              batchId: batch.id,
              batchNumber: batch.batchNumber,
              quantity: move,
              expiryDate: batch.expiryDate,
              costPrice: String(batch.costPrice),
            });
            remaining -= move;
          }
        }

        // One transaction keeps the physical batches, department ledger and hospital
        // aggregate aligned. For unbatched legacy items, the department balance is
        // still required and no aggregate-only fallback is permitted.
        const departmentBalance = await decreaseDepartmentStockBalance(tx, stockItem.id, departmentId, qty);
        const stockChanged = await tx.stockItem.updateMany({
          where: { id: stockItem.id, currentStock: { gte: qty } },
          data: { currentStock: { decrement: qty } },
        });
        if (stockChanged.count !== 1) throw new ValidationError(`Insufficient hospital-wide stock. Available: ${stockItem.currentStock}`);

        const claimed = await tx.medication.updateMany({
          where: { id: medicationId, attendanceId: encounterId, status: 'prescribed' },
          data: {
            status: 'dispensed', dispensedQuantity: qty, dispensedAt: new Date(), dispensedById: actorId,
            dispensedBatchNumber: batchAllocations.length === 1 ? batchAllocations[0].batchNumber : undefined,
            dispensedExpiryDate: batchAllocations.length === 1 ? batchAllocations[0].expiryDate : undefined,
            dispensedUnitCost: batchAllocations.length === 1 ? batchAllocations[0].costPrice : stockItem.costPrice,
            dispensedUnitPrice,
          },
        });
        if (claimed.count !== 1) throw new ConflictError('Medication has already been dispensed or is no longer available');

        updateData.status = 'dispensed';
        updateData.dispensedQuantity = qty;
        updateData.dispensedAt = new Date();
        updateData.dispensedById = actorId;
        updateData.dispensedBatchNumber = batchAllocations.length === 1 ? batchAllocations[0].batchNumber : undefined;
        updateData.dispensedExpiryDate = batchAllocations.length === 1 ? batchAllocations[0].expiryDate : undefined;
        updateData.dispensedUnitCost = batchAllocations.length === 1 ? batchAllocations[0].costPrice : stockItem.costPrice;
        updateData.dispensedUnitPrice = dispensedUnitPrice;

        const current = await tx.stockItem.findUnique({
          where: { id: stockItem.id }, select: { currentStock: true },
        });
        if (!current) throw new NotFoundError('Stock item', stockItem.id);
        const dispenseMovement = await tx.stockTransaction.create({
          data: {
            stockItemId: stockItem.id, medicationId, transactionType: 'sale', quantity: qty,
            // balanceAfter is a location snapshot, not the hospital-wide aggregate.
            balanceAfter: departmentBalance.quantity, performedBy: actorId,
            reference: `Encounter ${encounterId}`,
            notes: batchCount > 0 ? 'Dispensed using FEFO batch allocation' : 'Dispensed from unbatched department stock',
            departmentId,
            batchAllocations: batchAllocations as any,
          },
        });
        await appendStockMovementAudit(tx, 'create', actorId, dispenseMovement, undefined, { workflow: 'medication_dispensing' });
      } else if (data.quantity !== undefined) {
        updateData.quantity = data.quantity;
      }

      if (data.status === 'administered') {
        updateData.administeredAt = new Date();
        updateData.administeredById = actorId;
      }

      // Resolve and validate a due dose before any clinical record is changed.
      // A medication must not appear administered when no dose could be recorded.
      let administrationDose: any = null;
      if (data.status === 'administered') {
        administrationDose = data.doseId
          ? await tx.medicationDose.findUnique({ where: { id: data.doseId } })
          : await tx.medicationDose.findFirst({
              where: { medicationId, status: { in: ['scheduled', 'due', 'late'] } },
              orderBy: { doseNumber: 'asc' },
            });
        if (data.doseId && !administrationDose) throw new NotFoundError('Medication dose', data.doseId);
        if (administrationDose && administrationDose.medicationId !== medicationId) {
          throw new ValidationError('The selected dose does not belong to this medication');
        }
        if (administrationDose && !['scheduled', 'due', 'late'].includes(administrationDose.status)) {
          throw new ConflictError('This medication dose is no longer awaiting administration');
        }
        if (!administrationDose) {
          throw new ConflictError('No scheduled medication dose is awaiting administration; create or select the correct dose before recording administration');
        }
      }

      let replacementSchedule: ReturnType<MarService['parseSchedule']> | null = null;
      const isPrescriptionEdit = prescriptionFields.some((field) => data[field] !== undefined);
      if (isPrescriptionEdit && med.status === 'prescribed') {
        const nextDosage = String(data.dosage ?? med.dosage ?? '');
        const nextFrequency = String(data.frequency ?? med.frequency ?? '');
        const nextDuration = String(data.duration ?? med.duration ?? '');
        const nextPrnIndication = String(data.prnIndication ?? med.prnIndication ?? '').trim();
        const normalizedFrequency = nextFrequency.trim().toLowerCase();
        const frequencyAliases: Record<string, string> = {
          once: 'OD', od: 'OD', 'once daily': 'OD', daily: 'OD',
          bd: 'BD', bid: 'BD', 'twice daily': 'BD',
          tds: 'TDS', tid: 'TDS', 'three times daily': 'TDS',
          qid: 'QID', qds: 'QID', 'four times daily': 'QID',
          stat: 'STAT', prn: 'PRN', sos: 'PRN', 'as needed': 'PRN',
          nocte: 'NOCTE', mane: 'MANE',
        };
        const schedule = this.marService.parseSchedule(nextFrequency, nextDuration, new Date());
        const nextFrequencyCode = frequencyAliases[normalizedFrequency] ??
          (/^(?:q\s*\d+\s*h|every\s+\d+\s*hours?)$/.test(normalizedFrequency) ? 'INTERVAL' : null);
        if (nextFrequencyCode === 'PRN' && !nextPrnIndication) {
          throw new ValidationError('An indication is required for PRN medication');
        }
        const doseMatch = nextDosage.trim().match(/^([0-9]+(?:\.\d+)?)\s*(mcg|μg|ug|mg|g|ml|mL|iu|units?)$/i);
        const intervalMatch = normalizedFrequency.match(/^(?:q\s*|every\s+)(\d+)\s*h(?:ours?)?$/);
        const durationMatch = nextDuration.trim().match(/^([0-9]+)\s*(hours?|hrs?|h|days?|d|weeks?|wks?)$/i);
        const unit = doseMatch?.[2].toLowerCase();
        Object.assign(updateData, {
          doseAmount: doseMatch ? new Prisma.Decimal(doseMatch[1]) : null,
          doseUnit: unit ? (unit === 'μg' || unit === 'ug' ? 'mcg' : unit) : null,
          frequencyCode: nextFrequencyCode,
          frequencyIntervalHours: nextFrequencyCode === 'INTERVAL'
            ? Number(intervalMatch?.[1] ?? schedule.intervalHours)
            : null,
          durationValue: durationMatch ? Number(durationMatch[1]) : null,
          durationUnit: durationMatch
            ? (/^h|hour|hr/i.test(durationMatch[2]) ? 'hours' : /^w/i.test(durationMatch[2]) ? 'weeks' : 'days')
            : null,
          quantityUnit: data.quantityUnit ?? med.quantityUnit ?? med.StockItem?.unitOfMeasure ?? null,
          prnIndication: nextPrnIndication || null,
          prnMaxDosesPerDay: data.prnMaxDosesPerDay ?? med.prnMaxDosesPerDay ?? null,
          prnMinimumIntervalHours: data.prnMinimumIntervalHours ?? med.prnMinimumIntervalHours ?? null,
          prescriptionVersion: { increment: 1 },
        });
        const administeredDoseCount = await tx.medicationDose.count({
          where: { medicationId, status: 'administered' },
        });
        if (administeredDoseCount > 0) {
          throw new ConflictError('This prescription already has administered doses and cannot be rewritten; use the documented clinical correction workflow');
        }
        await tx.medicationDose.updateMany({
          where: { medicationId, status: { in: ['scheduled', 'due', 'late'] } },
          data: { status: 'discontinued', varianceReason: 'Prescription amended; replacement schedule created' },
        });
        replacementSchedule = schedule;
      }

      const updated = await tx.medication.update({
        where: { id: medicationId },
        data: updateData,
        include: { StockItem: { select: { id: true, name: true, currentStock: true, unitOfMeasure: true } } },
      });
      if (replacementSchedule && replacementSchedule.requiredDoses > 0) {
        const lastDose = await tx.medicationDose.findFirst({
          where: { medicationId },
          orderBy: { doseNumber: 'desc' },
          select: { doseNumber: true },
        });
        const firstDoseNumber = (lastDose?.doseNumber ?? 0) + 1;
        const replacementRows = Array.from({ length: replacementSchedule.requiredDoses }, (_, index) => ({
          medicationId,
          doseNumber: firstDoseNumber + index,
          scheduledAt: new Date(replacementSchedule!.firstDoseAt.getTime() + index * replacementSchedule!.intervalHours * 3_600_000),
          status: 'scheduled' as const,
          dose: updated.dosage,
          route: updated.route,
          doseAmount: updated.doseAmount,
          doseUnit: updated.doseUnit,
        }));
        await tx.medicationDose.createMany({ data: replacementRows });
      }

      if (administrationDose) {
        // Conditional claim prevents two staff sessions from recording the same dose.
        const claimedDose = await tx.medicationDose.updateMany({
          where: { id: administrationDose.id, medicationId, status: { in: ['scheduled', 'due', 'late'] } },
          data: {
            status: 'administered',
            administeredAt: updateData.administeredAt,
            administeredById: updateData.administeredById,
            site: data.site ?? undefined,
            notes: data.notes ?? undefined,
            recordedAt: new Date(),
          },
        });
        if (claimedDose.count !== 1) {
          throw new ConflictError('This medication dose was recorded by another user or is no longer awaiting administration');
        }
      }

      const changedFields = Object.keys(data).filter((field) =>
        ['status', 'quantity', 'dosage', 'frequency', 'duration', 'route', 'instructions', 'notes', 'doseId', 'site', 'doseAmount', 'doseUnit', 'frequencyCode', 'frequencyIntervalHours', 'durationValue', 'durationUnit', 'quantityUnit', 'prnIndication', 'prnMaxDosesPerDay', 'prnMinimumIntervalHours'].includes(field),
      );
      if (changedFields.length > 0 || administrationDose || isDispensing || isDispensedQuantityCorrection) {
        await appendClinicalRecordAudit(tx, actorId, 'Medication', medicationId, 'update', {
          id: med.id, status: med.status, quantity: med.quantity,
          dispensedQuantity: med.dispensedQuantity ?? null,
          dispensedAt: med.dispensedAt ?? null, administeredAt: med.administeredAt ?? null,
        }, {
          id: updated.id, status: updated.status, quantity: updated.quantity,
          dispensedQuantity: updated.dispensedQuantity ?? null,
          dispensedAt: updated.dispensedAt ?? null, administeredAt: updated.administeredAt ?? null,
        }, {
          workflow: isDispensing ? 'medication_dispensed' : administrationDose ? 'medication_administered' : isDispensedQuantityCorrection ? 'dispensed_medication_quantity_corrected' : 'prescription_amended',
          changedFields: changedFields.filter((field) => !['instructions', 'notes', 'dosage', 'frequency', 'duration', 'route'].includes(field)),
          prescriptionTextOmitted: true,
          clinicalValuesOmitted: true,
        });
      }
      return isDispensedQuantityCorrection ? { ...updated, financialAdjustment } : updated;
    });
  }

  private async removeLinkedClinicalBillLine(tx: any, attendanceId: string, sourceKey: string, userId: string | undefined, reason: string) {
    const line = await tx.billLineItem.findFirst({
      where: { sourceKey, isVoided: false },
      include: { bill: true },
    });
    if (!line || line.bill.attendanceId !== attendanceId) return;
    if (line.bill.status === 'cancelled') {
      throw new ConflictError('The linked bill is already cancelled; reconcile the bill before removing this clinical order.');
    }
    if (Number(line.bill.paidAmount || 0) > 0) {
      throw new ConflictError('This clinical charge has payment history. Process the required refund or credit adjustment before removing the order.');
    }
    if (!userId) throw new ConflictError('A responsible user is required to remove a clinical order.');
    const actorId = await this.requireActorId(userId);

    const now = new Date();
    await tx.billLineItem.update({
      where: { id: line.id },
      data: { isVoided: true, voidReason: reason, voidedAt: now, voidedById: actorId },
    });

    const activeLines = await tx.billLineItem.findMany({
      where: { billId: line.billId, isVoided: false },
      select: { lineTotal: true, vatAmount: true, patientPayableAmount: true, insuranceCoveredAmount: true, pricingBasis: true },
    });
    const asNumber = (value: any) => value == null ? 0 : Number(value.toString());
    const subtotal = activeLines.reduce((sum: number, item: any) => sum + asNumber(item.lineTotal), 0);
    const taxAmount = activeLines.reduce((sum: number, item: any) => sum + asNumber(item.vatAmount), 0);
    const insuranceCovered = activeLines.reduce((sum: number, item: any) => sum + asNumber(item.insuranceCoveredAmount), 0);
    const grossPatientLiability = activeLines.reduce((sum: number, item: any) => {
      const patientAmount = asNumber(item.patientPayableAmount);
      const insuranceAmount = asNumber(item.insuranceCoveredAmount);
      return sum + (item.pricingBasis === 'cash' && patientAmount === 0 && insuranceAmount === 0
        ? asNumber(item.lineTotal)
        : patientAmount);
    }, 0);
    const patientPayable = Math.max(0, grossPatientLiability - asNumber(line.bill.waiverAmount)) + taxAmount;
    const totalAmount = subtotal + taxAmount;
    const paidAmount = asNumber(line.bill.paidAmount);
    const balance = Math.max(0, patientPayable - paidAmount);

    await tx.bill.update({
      where: { id: line.billId },
      data: {
        subtotal,
        taxAmount,
        totalAmount,
        insuranceCovered,
        patientPayable,
        balance,
        updatedById: actorId,
        status: balance <= 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'pending',
      },
    });

    if (line.bill.paymentMode === 'corporate' && line.bill.corporateAccountId) {
      const removedCharge = Math.max(0, asNumber(line.bill.totalAmount) - totalAmount);
      if (removedCharge > 0) {
        await tx.corporateAccount.update({
          where: { id: line.bill.corporateAccountId },
          data: { currentBalance: { decrement: removedCharge } },
        });
      }
    }

    if (typeof tx.bill.aggregate === 'function' && tx.attendance?.update) {
      const totals = await tx.bill.aggregate({
        where: { attendanceId, status: { not: 'cancelled' }, paymentMode: { notIn: ['private_insurance', 'corporate'] } },
        _sum: { totalAmount: true, paidAmount: true, balance: true },
      });
      await tx.attendance.update({
        where: { id: attendanceId },
        data: {
          totalBill: asNumber(totals._sum.totalAmount),
          paidAmount: asNumber(totals._sum.paidAmount),
          outstandingBalance: asNumber(totals._sum.balance),
        },
      });
    }
  }


  private async ensureClinicalOrderNotClaimed(tx: any, relationField: 'labTestId' | 'scanId' | 'procedureId' | 'medicationId', id: string) {
    const claimItem = await tx.insuranceClaimItem.findFirst({
      where: { [relationField]: id },
      select: { id: true },
    });
    if (claimItem) {
      throw new ConflictError('This clinical order is already linked to an insurance claim. Correct the claim first before removing the order.');
    }
  }

  async removeMedication(encounterId: string, medicationId: string, userId?: string, options: any = {}) {
    const actorId = userId ? await this.requireActorId(userId) : undefined;
    return this.prisma.$transaction(async (tx) => {
      const medication = await tx.medication.findFirst({
        where: { id: medicationId, attendanceId: encounterId },
        select: {
          id: true, status: true, quantity: true, dispensedQuantity: true, dispensedAt: true,
          dispensedById: true, administeredAt: true, stockItemId: true, prescribedAt: true,
          prescribedById: true, dispensingStartedAt: true,
        },
      });
      if (!medication) throw new NotFoundError('Medication', medicationId);
      if (medication.status === 'administered' || medication.administeredAt) {
        throw new ConflictError('A dispensed or administered medication cannot be removed through ordinary deletion; an administered medication requires documented clinical correction.');
      }
      if (medication.status === 'dispensed' &&
          (options.returnConfirmed !== true || !String(options.returnReason || '').trim())) {
        throw new ValidationError('A dispensed or administered medication cannot be removed through ordinary deletion without a documented dispensing return or clinical correction. Confirm that the physical medicine has been returned unopened and provide a reason.');
      }
      await this.requireUnfinalizedClinicalEncounter(encounterId, tx);
      await this.ensureClinicalOrderNotClaimed(tx, 'medicationId', medicationId);
      if (medication.status === 'dispensed') {
        const administeredDoses = await tx.medicationDose.count({ where: { medicationId, status: 'administered' } });
        if (administeredDoses > 0) throw new ConflictError('A medication with administered doses cannot be deleted.');
        await this.requirePharmacyCorrectionRole(tx, actorId!);
        await this.correctDispensedMedicationStock(
          tx, medication, 0, actorId!, true, options.returnReason,
        );
        await this.removeLinkedClinicalBillLine(tx, encounterId, `medication:${medicationId}`, userId, 'Dispensed medication returned and removed after stock correction');
      } else if (medication.status === 'prescribed') {
        if (medication.dispensingStartedAt) {
          throw new ConflictError('A prescription with pharmacy dispensing in progress cannot be deleted; resolve the pharmacy task first');
        }
        await this.removeLinkedClinicalBillLine(tx, encounterId, `medication:${medicationId}`, userId, 'Undispensed prescription removed from Medical Entries');
      } else {
        throw new ConflictError('Only a prescribed or safely returned dispensed medication can be removed.');
      }
      const deleteWhere: any = { id: medicationId, attendanceId: encounterId, status: medication.status };
      if (medication.status === 'dispensed') {
        deleteWhere.dispensedQuantity = medication.dispensedQuantity;
        deleteWhere.administeredAt = null;
      }
      const deleted = await tx.medication.deleteMany({ where: deleteWhere });
      if (deleted.count !== 1) throw new ConflictError('Prescription status changed; refresh and try again');
      await appendClinicalRecordAudit(tx, actorId, 'Medication', medicationId, 'delete', {
        id: medication.id, status: medication.status, quantity: medication.quantity,
        dispensedQuantity: medication.dispensedQuantity ?? null,
        prescribedAt: medication.prescribedAt, prescribedById: medication.prescribedById,
      }, undefined, {
        workflow: medication.status === 'dispensed' ? 'dispensed_medication_returned_and_removed' : 'prescription_removed',
        prescriptionTextOmitted: true,
        returnReasonProvided: medication.status === 'dispensed',
      });
      return { id: medicationId, status: 'deleted' as const };
    });
  }

async addLabTest(encounterId: string, data: AddLabTestDTO, userId: string) {
  const actorId = await this.requireActorId(userId);
  await this.requireOpenEncounter(encounterId);
  let templateId: string | undefined;

  if (data.serviceCatalogId) {
    const catalogEntry = await this.prisma.serviceCatalog.findUnique({
      where: { id: data.serviceCatalogId },
      select: { labTestTemplateId: true, name: true, code: true, serviceType: true },
    });
    if (!catalogEntry) throw new NotFoundError('Lab service', data.serviceCatalogId);
    if (catalogEntry.serviceType !== 'lab_test') {
      throw new ValidationError(`Service "${catalogEntry.name}" is not a laboratory service`);
    }
    if (!catalogEntry.labTestTemplateId) {
      throw new ValidationError(
        `ServiceCatalog entry "${catalogEntry.name}" (${catalogEntry.code}) is not linked to a lab test template. ` +
        'Ask an admin to fix the catalog linkage.',
      );
    }
    templateId = catalogEntry.labTestTemplateId;
  } else {
    templateId = data.templateId;
  }
  if (!templateId) throw new ValidationError('A lab test template or service catalog entry is required');

  const template = await this.prisma.labTestTemplate.findUnique({ where: { id: templateId }, select: { id: true } });
  if (!template) throw new NotFoundError('Lab test template', templateId);

  return this.prisma.$transaction(async (tx) => {
    await this.requireOpenEncounter(encounterId, tx);
    const created = await tx.labTest.create({
      data: {
        attendanceId: encounterId, templateId, serviceCatalogId: data.serviceCatalogId ?? null,
        status: 'requested', priority: data.priority ?? 'routine', requestedAt: new Date(),
        createdById: actorId, notes: data.notes ?? null,
      },
      include: {
        LabTestTemplate: true,
        ServiceCatalog: { select: { id: true, name: true, code: true } },
      },
    });
    await appendClinicalRecordAudit(tx, actorId, 'LabTest', created.id, 'create', undefined, {
      id: created.id, templateId: created.templateId, serviceCatalogId: created.serviceCatalogId,
      status: created.status, priority: created.priority, requestedAt: created.requestedAt, createdById: created.createdById,
    }, { workflow: 'lab_order_requested' });
    return created;
  });
}

  async updateLabTestStatus(labOrderId: string, status: string, data: any, userId: string) {
    const actorId = await this.requireActorId(userId);
    if (!['requested', 'in_progress', 'completed', 'cancelled'].includes(status)) throw new ValidationError('Unsupported laboratory order status');
    if (data.priority !== undefined && !['routine', 'urgent', 'stat'].includes(String(data.priority))) throw new ValidationError('Unsupported laboratory priority');

    // A lab result and its audit evidence must commit together. Lock the order
    // before validating its current state so two staff members cannot both
    // complete or overwrite the same result concurrently.
    return this.prisma.$transaction(async (tx) => {
      if (typeof tx.$queryRaw === "function") {
        await tx.$queryRaw`SELECT "id" FROM "LabTest" WHERE "id" = ${labOrderId} FOR UPDATE`;
      }
      const current = await tx.labTest.findUnique({
        where: { id: labOrderId },
        select: { id: true, status: true, attendanceId: true, result: true },
      });
      if (!current) throw new NotFoundError('Laboratory order', labOrderId);
      if (current.status === 'cancelled') throw new ConflictError('A cancelled laboratory order cannot be reopened or changed');
      const isCompletedResultCorrection = current.status === 'completed';
      if (isCompletedResultCorrection && status !== 'completed') {
        throw new ConflictError('A completed laboratory result must remain completed when corrected');
      }
      if (current.status === 'in_progress' && status === 'requested') throw new ConflictError('A laboratory order in progress cannot return to requested');
      // Completed results may be corrected even after the clinical encounter is closed.
      // The correction remains a completed result and is recorded in the audit trail.
      if (!isCompletedResultCorrection) await this.requireOpenEncounter(current.attendanceId, tx);

      const finalResult = data.result !== undefined ? data.result : current.result;
      const hasMeaningfulLabResult = (value: unknown): boolean => {
        if (typeof value === 'string') return value.trim().length > 0;
        if (typeof value === 'number') return Number.isFinite(value);
        if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
        const record = value as Record<string, unknown>;
        if (Array.isArray(record.parameters)) {
          return record.parameters.some((parameter: any) =>
            parameter && typeof parameter === 'object' &&
            parameter.value !== null && parameter.value !== undefined &&
            String(parameter.value).trim() !== ''
          );
        }
        if ('value' in record) return hasMeaningfulLabResult(record.value);
        return Object.values(record).some((item) => typeof item === 'string' && item.trim().length > 0);
      };
      if (status === 'completed' && !hasMeaningfulLabResult(finalResult)) {
        throw new ValidationError('A laboratory result must be recorded before completing the order');
      }

      const updateData: any = {};
      for (const field of ['result', 'normalRange', 'units', 'notes', 'priority']) {
        if (data[field] !== undefined) updateData[field] = data[field];
      }
      if (status !== current.status) updateData.status = status;
      if (status === 'completed' && !isCompletedResultCorrection) { updateData.completedAt = new Date(); updateData.performedById = actorId; }
      else if (status === 'in_progress') updateData.performedById = actorId;
      if (!Object.keys(updateData).length) throw new ValidationError('No laboratory order changes were provided');

      const changed = await tx.labTest.updateMany({
        where: { id: labOrderId, status: current.status },
        data: updateData,
      });
      if (changed.count !== 1) throw new ConflictError('Laboratory order status changed; refresh and try again');
      const updated = await tx.labTest.findUnique({
        where: { id: labOrderId },
        select: { id: true, status: true },
      });
      if (!updated) throw new NotFoundError('Laboratory order', labOrderId);

      // Never copy the actual result, notes, or patient data into the audit row.
      await appendAuditLogWithinTransaction(tx, {
        entityType: 'LabTest',
        entityId: labOrderId,
        action: 'update',
        performedById: actorId,
        previousState: { status: current.status },
        newState: { status: updated.status },
        metadata: {
          operation: isCompletedResultCorrection ? 'laboratory_result_correction' : 'laboratory_result_update',
          correction: isCompletedResultCorrection,
          fromStatus: current.status,
          toStatus: updated.status,
          changedFields: Object.keys(updateData),
          clinicalContentOmitted: true,
        },
      });

      return tx.labTest.findUnique({ where: { id: labOrderId } });
    }, { timeout: 15000, maxWait: 5000 });
  }

  async removeLabTest(encounterId: string, labOrderId: string, userId?: string) {
    const actorId = userId ? await this.requireActorId(userId) : undefined;
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.labTest.findFirst({
        where: { id: labOrderId, attendanceId: encounterId },
        select: { id: true, status: true, priority: true, performedById: true, completedAt: true, requestedAt: true, createdById: true },
      });
      if (!current) throw new NotFoundError('Lab order in encounter', labOrderId);
      if (current.status === 'completed' || current.status === 'cancelled') {
        throw new ConflictError('A completed or already cancelled laboratory order cannot be removed');
      }
      await this.requireOpenEncounter(encounterId, tx);
      await this.ensureClinicalOrderNotClaimed(tx, 'labTestId', labOrderId);
      await this.removeLinkedClinicalBillLine(tx, encounterId, `lab-test:${labOrderId}`, userId, 'Laboratory order removed/cancelled from Medical Entries');
      if (current.status === 'requested') {
        const deleted = await tx.labTest.deleteMany({ where: { id: labOrderId, attendanceId: encounterId, status: 'requested' } });
        if (deleted.count !== 1) throw new ConflictError('Laboratory order status changed; refresh and try again');
        await appendClinicalRecordAudit(tx, actorId, 'LabTest', labOrderId, 'delete', {
          id: current.id, status: current.status, priority: current.priority,
          performedById: current.performedById, completedAt: current.completedAt,
          requestedAt: current.requestedAt, createdById: current.createdById,
        }, undefined, { workflow: 'lab_order_removed' });
        return { id: labOrderId, status: 'deleted' as const };
      }
      const cancelled = await tx.labTest.updateMany({
        where: { id: labOrderId, attendanceId: encounterId, status: 'in_progress' },
        data: { status: 'cancelled' },
      });
      if (cancelled.count !== 1) throw new ConflictError('Laboratory order status changed; refresh and try again');
      await appendClinicalRecordAudit(tx, actorId, 'LabTest', labOrderId, 'update', {
        id: current.id, status: current.status, priority: current.priority,
        performedById: current.performedById, completedAt: current.completedAt,
      }, {
        id: current.id, status: 'cancelled', priority: current.priority,
        performedById: current.performedById, completedAt: current.completedAt,
      }, { workflow: 'lab_order_cancelled' });
      return { id: labOrderId, status: 'cancelled' as const };
    });
  }

async addScan(encounterId: string, data: any, userId: string) {
  const actorId = await this.requireActorId(userId);
  await this.requireOpenEncounter(encounterId);
  let templateId: string | undefined;
  const serviceCatalogId = data.serviceCatalogId as string | undefined;

  if (serviceCatalogId) {
    const catalogEntry = await this.prisma.serviceCatalog.findUnique({
      where: { id: serviceCatalogId },
      select: {
        id: true, name: true, code: true, nhisServiceCode: true, description: true, serviceType: true,
        scanTemplateId: true, subType: true, metadata: true, isNHISCovered: true,
        nhisRequiresAuth: true, isActive: true,
      },
    });
    if (!catalogEntry || catalogEntry.serviceType !== 'scan') {
      throw new NotFoundError('Scan service', serviceCatalogId);
    }

    if (catalogEntry.scanTemplateId) {
      const linkedTemplate = await this.prisma.scanTemplate.findUnique({
        where: { id: catalogEntry.scanTemplateId },
        select: { id: true },
      });
      templateId = linkedTemplate?.id;
    }

    if (!templateId) {
      const metadata = catalogEntry.metadata && typeof catalogEntry.metadata === 'object' && !Array.isArray(catalogEntry.metadata)
        ? catalogEntry.metadata as Record<string, unknown>
        : {};
      const scanType = metadata.scanType;
      const bodyPart = normalizeBodyPart(metadata.bodyPart ?? catalogEntry.subType);
      const scanCategory = normalizeScanCategory(catalogEntry.name, scanType);
      const investigationCode = String(catalogEntry.nhisServiceCode ?? '').trim().toUpperCase();
      const scanCode = String(catalogEntry.code ?? '').replace(/^SCAN[-_]/i, '').trim();
      if (!/^INVE[0-9]/.test(investigationCode)) {
        throw new ValidationError(`Scan service "${catalogEntry.name}" has no valid NHIS INVE investigation code.`);
      }
      if (!scanCode) throw new ValidationError(`Scan service "${catalogEntry.name}" has no catalogue scan code.`);

      templateId = await this.prisma.$transaction(async (tx) => {
        const currentCatalog = await tx.serviceCatalog.findUnique({
          where: { id: serviceCatalogId },
          select: { scanTemplateId: true },
        });
        if (!currentCatalog) throw new NotFoundError('Scan service', serviceCatalogId);
        if (currentCatalog.scanTemplateId) {
          const currentTemplate = await tx.scanTemplate.findUnique({
            where: { id: currentCatalog.scanTemplateId },
            select: { id: true },
          });
          if (currentTemplate) return currentTemplate.id;
        }

        const template = await tx.scanTemplate.upsert({
          where: { scanCode },
          create: {
            name: catalogEntry.name,
            investigationCode,
            scanCode,
            description: catalogEntry.description || catalogEntry.name,
            category: scanCategory,
            bodyPart,
            isNHISCovered: catalogEntry.isNHISCovered,
            nhisRequiresAuth: catalogEntry.nhisRequiresAuth,
            isActive: catalogEntry.isActive,
            preparationInstructions: typeof metadata.preparationInstructions === 'string' ? metadata.preparationInstructions : null,
            duration: typeof metadata.duration === 'number' ? metadata.duration : 30,
            contrastRequired: metadata.contrastRequired === true,
            scanType: typeof scanType === 'string' ? scanType : catalogEntry.name,
            resultTemplate: Array.isArray(metadata.resultTemplate) ? metadata.resultTemplate : undefined,
          },
          update: { investigationCode },
          select: { id: true },
        });
        await tx.serviceCatalog.update({
          where: { id: serviceCatalogId },
          data: { scanTemplateId: template.id },
        });
        return template.id;
      });
    }
  } else {
    templateId = data.templateId;
  }

  if (!templateId) throw new ValidationError('A scan template or service catalog entry is required');

  const template = await this.prisma.scanTemplate.findUnique({ where: { id: templateId } });
  if (!template) throw new NotFoundError('Scan template', templateId);

  return this.prisma.$transaction(async (tx) => {
    await this.requireOpenEncounter(encounterId, tx);
    const created = await tx.scan.create({
      data: {
        attendanceId: encounterId,
        templateId: template.id,
        serviceCatalogId: serviceCatalogId ?? null,
        scanType: template.scanType || template.name,
        description: template.description ?? null,
        bodyPart: data.bodyPart ?? null,
        status: 'requested',
        priority: data.priority ?? 'routine',
        requestedAt: new Date(),
        createdById: actorId,
      },
      include: { ScanTemplate: true },
    });
    await appendClinicalRecordAudit(tx, actorId, 'Scan', created.id, 'create', undefined, {
      id: created.id, templateId: created.templateId, serviceCatalogId: created.serviceCatalogId,
      status: created.status, priority: created.priority, requestedAt: created.requestedAt,
    }, { workflow: 'scan_order_requested' });
    return created;
  });
}

  async updateScanStatus(scanId: string, status: string, data: any, userId: string) {
    const actorId = await this.requireActorId(userId);
    if (!['requested', 'in_progress', 'completed', 'cancelled'].includes(status)) throw new ValidationError('Unsupported scan order status');
    if (data.priority !== undefined && !['routine', 'urgent', 'stat'].includes(String(data.priority))) throw new ValidationError('Unsupported scan priority');
    return this.prisma.$transaction(async (tx) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT "id" FROM "Scan" WHERE "id" = ${scanId} FOR UPDATE`;
      }
      const current = await tx.scan.findUnique({
      where: { id: scanId },
      select: { id: true, status: true, attendanceId: true, result: true, findings: true, impression: true },
    });
    if (!current) throw new NotFoundError('Scan order', scanId);
    if (current.status === 'cancelled') throw new ConflictError('A cancelled scan order cannot be reopened or changed');
    if (current.status === 'completed' && status !== 'completed') throw new ConflictError('A completed scan report can only be corrected while remaining completed');
    if (current.status === 'in_progress' && status === 'requested') throw new ConflictError('A scan in progress cannot return to requested');
    await this.requireOpenEncounter(current.attendanceId, tx);

    const finalReport = {
      result: data.result !== undefined ? data.result : current.result,
      findings: data.findings !== undefined ? data.findings : current.findings,
      impression: data.impression !== undefined ? data.impression : current.impression,
    };
    const hasReportText = Object.values(finalReport).some(
      (value) => typeof value === 'string' && value.trim().length > 0,
    );
    if (status === 'completed' && !hasReportText) {
      throw new ValidationError('Record scan findings, impression, or report text before completing the scan');
    }

    const updateData: any = {}
    for (const field of ['result', 'findings', 'impression', 'notes', 'priority']) {
      if (data[field] === undefined) continue;
      // Scan.result is a nullable String column. Template-driven forms send a
      // structured { templateId, values } object, so persist it as JSON text and
      // let the UI decode it when reopening the report.
      updateData[field] = field === 'result'
        ? serializeScanResultForStorage(data.result)
        : data[field];
    }
    if (data.imageUrls !== undefined) {
      if (!Array.isArray(data.imageUrls) || data.imageUrls.some((url: unknown) => typeof url !== 'string' || !url.trim())) throw new ValidationError('Scan image URLs must be a list of non-empty strings');
      updateData.imageUrls = data.imageUrls;
    }
    if (status !== current.status) updateData.status = status;
    if (status === 'completed') { updateData.completedAt = new Date(); updateData.performedById = actorId; }
    else if (status === 'in_progress') updateData.performedById = actorId;
    if (!Object.keys(updateData).length) throw new ValidationError('No scan order changes were provided');
      const changed = await tx.scan.updateMany({
      where: { id: scanId, status: current.status },
      data: updateData,
    });
      if (changed.count !== 1) throw new ConflictError('Scan order status changed; refresh and try again');
      const updated = await tx.scan.findUnique({ where: { id: scanId }, select: { id: true, status: true } });
      if (!updated) throw new NotFoundError('Scan order', scanId);
      await appendAuditLogWithinTransaction(tx, {
        entityType: 'Scan', entityId: scanId, action: 'update', performedById: actorId,
        previousState: { status: current.status }, newState: { status: updated.status },
        metadata: {
          operation: current.status === 'completed' ? 'scan_result_correction' : 'scan_result_update', fromStatus: current.status, toStatus: updated.status,
          changedFields: Object.keys(updateData).filter((field) => !['result', 'findings', 'impression', 'notes', 'imageUrls'].includes(field)),
          clinicalContentOmitted: ['result', 'findings', 'impression', 'notes', 'imageUrls'].some((field) => Object.prototype.hasOwnProperty.call(updateData, field)),
        },
      });
      return tx.scan.findUnique({ where: { id: scanId } });
    }, { timeout: 15000, maxWait: 5000 });
  }

  async removeScan(encounterId: string, scanId: string, userId?: string) {
    const actorId = userId ? await this.requireActorId(userId) : undefined;
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.scan.findFirst({
        where: { id: scanId, attendanceId: encounterId },
        select: { id: true, status: true, priority: true, performedById: true, completedAt: true, requestedAt: true, createdById: true },
      });
      if (!current) throw new NotFoundError('Scan in encounter', scanId);
      if (current.status === 'completed' || current.status === 'cancelled') {
        throw new ConflictError('A completed or already cancelled scan order cannot be removed');
      }
      await this.requireOpenEncounter(encounterId, tx);
      await this.ensureClinicalOrderNotClaimed(tx, 'scanId', scanId);
      await this.removeLinkedClinicalBillLine(tx, encounterId, `scan:${scanId}`, userId, 'Scan order removed/cancelled from Medical Entries');
      if (current.status === 'requested') {
        const deleted = await tx.scan.deleteMany({ where: { id: scanId, attendanceId: encounterId, status: 'requested' } });
        if (deleted.count !== 1) throw new ConflictError('Scan order status changed; refresh and try again');
        await appendClinicalRecordAudit(tx, actorId, 'Scan', scanId, 'delete', {
          id: current.id, status: current.status, priority: current.priority,
          performedById: current.performedById, completedAt: current.completedAt,
          requestedAt: current.requestedAt, createdById: current.createdById,
        }, undefined, { workflow: 'scan_order_removed' });
        return { id: scanId, status: 'deleted' as const };
      }
      const cancelled = await tx.scan.updateMany({
        where: { id: scanId, attendanceId: encounterId, status: 'in_progress' },
        data: { status: 'cancelled' },
      });
      if (cancelled.count !== 1) throw new ConflictError('Scan order status changed; refresh and try again');
      await appendClinicalRecordAudit(tx, actorId, 'Scan', scanId, 'update', {
        id: current.id, status: current.status, priority: current.priority,
      }, {
        id: current.id, status: 'cancelled', priority: current.priority,
      }, { workflow: 'scan_order_cancelled', fromStatus: current.status, toStatus: 'cancelled' });
      return { id: scanId, status: 'cancelled' as const };
    });
  }

async addProcedure(encounterId: string, data: any, userId: string) {
  const actorId = await this.requireActorId(userId);
  await this.requireOpenEncounter(encounterId);

  // Validate scheduling inputs before looking up templates or writing a procedure.
  let scheduledDate: Date | null = null;
  if (data.scheduledDate) {
    const parsedScheduledDate: Date = data.scheduledDate instanceof Date ? data.scheduledDate : new Date(data.scheduledDate);
    if (Number.isNaN(parsedScheduledDate.getTime())) {
      throw new ValidationError('Procedure scheduled date must be valid');
    }
    scheduledDate = parsedScheduledDate;
  }
  if (data.duration !== undefined && data.duration !== null &&
      (!Number.isInteger(Number(data.duration)) || Number(data.duration) < 1 || Number(data.duration) > 1440)) {
    throw new ValidationError('Procedure duration must be between 1 and 1440 minutes');
  }

  let templateId: string | undefined;
  const serviceCatalogId = data.serviceCatalogId as string | undefined;

  if (serviceCatalogId) {
    const catalogEntry = await this.prisma.serviceCatalog.findUnique({
      where: { id: serviceCatalogId },
      select: { procedureTemplateId: true, name: true, code: true, serviceType: true },
    });
    if (!catalogEntry || catalogEntry.serviceType !== 'procedure') {
      throw new NotFoundError('Procedure service', serviceCatalogId);
    }
    if (['PROC-ZOOM02A', 'ZOOM02A'].includes(String(catalogEntry.code || '').toUpperCase())) {
      throw new ValidationError('Detention for observation and treatment is an inpatient detention service, not a theatre procedure. Use the admission/detention workflow.');
    }
    if (!catalogEntry.procedureTemplateId) {
      throw new ValidationError(`ServiceCatalog "${catalogEntry.name}" (${catalogEntry.code}) is not linked to a procedure template`);
    }
    templateId = catalogEntry.procedureTemplateId;
  } else {
    templateId = data.templateId;
  }

  if (!templateId) throw new ValidationError('A procedure template or service catalog entry is required');

  const template = await this.prisma.procedureTemplate.findUnique({ where: { id: templateId } });
  if (!template) throw new NotFoundError('Procedure template', templateId);
  if (['PROC-ZOOM02A', 'ZOOM02A'].includes(String(template.procedureCode || '').toUpperCase())) {
    throw new ValidationError('Detention for observation and treatment is an inpatient detention service, not a theatre procedure. Use the admission/detention workflow.');
  }

  return this.prisma.$transaction(async (tx) => {
    await this.requireOpenEncounter(encounterId, tx);
    const created = await tx.procedure.create({
      data: {
        attendanceId: encounterId,
        templateId: template.id,
        serviceCatalogId: serviceCatalogId ?? null,
        status: 'scheduled',
        scheduledDate,
        notes: data.notes ?? null,
        duration: data.duration ?? null,
        createdById: actorId,
      },
      include: { ProcedureTemplate: true },
    });
    await appendClinicalRecordAudit(tx, actorId, 'Procedure', created.id, 'create', undefined, {
      id: created.id, templateId: created.templateId, serviceCatalogId: created.serviceCatalogId,
      status: created.status, scheduledDate: created.scheduledDate, duration: created.duration,
      createdById: created.createdById,
    }, { workflow: 'procedure_scheduled' });
    return created;
  });
}

  async updateProcedureStatus(procedureId: string, status: string, data: any, userId: string) {
    const actorId = await this.requireActorId(userId);
    if (!['scheduled', 'in_progress', 'completed', 'cancelled'].includes(status)) throw new ValidationError('Unsupported procedure status; use scheduled, in_progress, completed or cancelled');
    if (data.bloodLoss !== undefined && data.bloodLoss !== null) {
      const rawBloodLoss = data.bloodLoss;
      const estimatedBloodLoss = Number(rawBloodLoss);
      if ((typeof rawBloodLoss === 'string' && rawBloodLoss.trim() === '') ||
          !Number.isFinite(estimatedBloodLoss) || estimatedBloodLoss < 0) {
        throw new ValidationError('Estimated blood loss must be a valid non-negative number of millilitres');
      }
      data = { ...data, bloodLoss: estimatedBloodLoss };
    }
    const actor = data.clinicalRecord !== undefined
      ? await this.prisma.user.findUnique({
          where: { id: actorId },
          select: { id: true, fullName: true, username: true },
        })
      : null;
    return this.prisma.$transaction(async (tx) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT "id" FROM "Procedure" WHERE "id" = ${procedureId} FOR UPDATE`;
      }
      const current = await tx.procedure.findUnique({ where: { id: procedureId }, select: { id: true, status: true, attendanceId: true, clinicalRecord: true } });
    if (!current) throw new NotFoundError('Procedure', procedureId);
    if (current.status === 'cancelled') throw new ConflictError('A cancelled procedure cannot be reopened or changed');
    if (current.status === 'completed') throw new ConflictError('A completed procedure record is locked; use the documented clinical correction workflow');
    if (current.status === 'in_progress' && status === 'scheduled') throw new ConflictError('A procedure in progress cannot return to scheduled');
    await this.requireOpenEncounter(current.attendanceId, tx);
    const updateData: any = {}
    for (const field of ['notes', 'complications', 'outcome', 'anesthesiaNotes', 'intraOperativeNotes', 'postOperativeNotes', 'assistantId', 'scheduledDate', 'duration', 'bloodLoss', 'clinicalRecord']) {
      if (data[field] !== undefined) updateData[field] = data[field];
    }
    // Preserve legacy/free-text outcome values from existing records and integrations.
    // Completion requires a meaningful value, while the frontend presents the standard choices.
    if (data.outcome !== undefined && data.outcome !== null &&
        (typeof data.outcome !== 'string' || data.outcome.length > 1000)) {
      throw new ValidationError('Theatre procedure outcome must be text of 1000 characters or fewer');
    }
    if (data.clinicalRecord !== undefined) {
      const record = data.clinicalRecord;
      if (!record || typeof record !== 'object' || Array.isArray(record)) {
        throw new ValidationError('Theatre clinical record must be a structured object');
      }
      const booleanFields = ['identityConfirmed', 'procedureAndSiteConfirmed', 'siteMarked', 'consentConfirmed', 'allergyStatusReviewed', 'preOpAssessmentCompleted', 'instrumentCountsCorrect', 'specimenLabelled'];
      for (const field of booleanFields) {
        if (record[field] !== undefined && typeof record[field] !== 'boolean') {
          throw new ValidationError(`Theatre checklist field ${field} must be true or false`);
        }
      }
      if (record.instrumentCountsStatus !== undefined && !['', 'correct', 'not_applicable', 'discrepancy'].includes(String(record.instrumentCountsStatus))) {
        throw new ValidationError('Invalid instrument/swab/needle count status');
      }
      if (record.customProtocolFields !== undefined) {
        if (!Array.isArray(record.customProtocolFields) || record.customProtocolFields.length > 100) {
          throw new ValidationError('Hospital-specific theatre protocol fields must be a list of no more than 100 fields');
        }
        const allowedTypes = ['note', 'text', 'number', 'date', 'time', 'checkbox'];
        const seenIds = new Set<string>();
        for (const field of record.customProtocolFields) {
          if (!field || typeof field !== 'object' || Array.isArray(field)) {
            throw new ValidationError('Each hospital-specific theatre protocol field must be an object');
          }
          if (typeof field.id !== 'string' || !field.id.trim() || field.id.length > 200 || seenIds.has(field.id)) {
            throw new ValidationError('Each hospital-specific theatre protocol field needs a unique valid ID');
          }
          seenIds.add(field.id);
          if (typeof field.label !== 'string' || !field.label.trim() || field.label.length > 160) {
            throw new ValidationError('Each hospital-specific theatre protocol field needs a label of 160 characters or fewer');
          }
          if (!allowedTypes.includes(field.type)) {
            throw new ValidationError('Unsupported hospital-specific theatre protocol field type');
          }
          if (field.required !== undefined && typeof field.required !== 'boolean') {
            throw new ValidationError('Hospital-specific theatre protocol required flag must be true or false');
          }
          if (field.type === 'checkbox') {
            if (field.value !== undefined && typeof field.value !== 'boolean') {
              throw new ValidationError(`Protocol field ${field.label} must use a true/false value`);
            }
          } else if (field.value !== undefined && typeof field.value !== 'string' && typeof field.value !== 'number') {
            throw new ValidationError(`Protocol field ${field.label} must contain text or a number`);
          }
          const hasFieldValue = field.value !== undefined && String(field.value).trim() !== '';
          if (hasFieldValue && field.type === 'number' && !Number.isFinite(Number(field.value))) {
            throw new ValidationError(`Protocol field ${field.label} must contain a valid number`);
          }
          if (hasFieldValue && field.type === 'date') {
            const dateValue = String(field.value);
            const parsedDate = new Date(`${dateValue}T00:00:00.000Z`);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== dateValue) {
              throw new ValidationError(`Protocol field ${field.label} must contain a valid date in YYYY-MM-DD format`);
            }
          }
          if (hasFieldValue && field.type === 'time' && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(field.value))) {
            throw new ValidationError(`Protocol field ${field.label} must contain a valid time in HH:MM format`);
          }
          if (typeof field.value === 'string' && field.value.length > 10000) {
            throw new ValidationError(`Protocol field ${field.label} exceeds the maximum supported length`);
          }
          if (status === 'completed' && field.required === true) {
            const hasValue = field.type === 'checkbox' ? field.value === true : String(field.value ?? '').trim() !== '';
            if (!hasValue) {
              throw new ValidationError(`Complete the required hospital protocol field: ${field.label}`);
            }
          }
        }
      }
      const textFields = ['indication', 'preOpDiagnosis', 'operativeSite', 'consentNotes', 'allergyNotes', 'asaClass', 'consentStatus', 'anesthesiaType', 'surgeonName', 'assistantName', 'anaesthetistName', 'scrubNurseName', 'circulatingNurseName', 'incisionTime', 'closureTime', 'specimens', 'postOpDestination', 'postOpPlan', 'handoverNotes', 'instrumentCountsStatus', 'instrumentCountNotes'];
      for (const field of textFields) {
        if (record[field] !== undefined && typeof record[field] !== 'string') {
          throw new ValidationError(`Theatre clinical record field ${field} must be text`);
        }
        if (typeof record[field] === 'string' && record[field].length > 10000) {
          throw new ValidationError(`Theatre clinical record field ${field} exceeds the maximum supported length`);
        }
      }
      // Enforce native time-input constraints at the API boundary as well.
      for (const field of ['incisionTime', 'closureTime']) {
        const value = record[field];
        if (value !== undefined && value !== null && String(value).trim() !== '' &&
            !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(value))) {
          throw new ValidationError(`Theatre clinical record field ${field} must be a valid time in HH:MM format`);
        }
      }
    }
    if (status === 'completed') {
      const record = data.clinicalRecord;
      if (record?.workflow === 'minor') {
        const minor = record.minorProcedure;
        if (!minor || typeof minor !== 'object' || Array.isArray(minor) || !String(minor.procedureDetails || '').trim()) {
          throw new ValidationError('Document the minor procedure performed before completing this record');
        }
        if (!String(minor.outcome || data.outcome || '').trim()) {
          throw new ValidationError('Select and document the minor procedure outcome before completing the record');
        }
        for (const field of ['indication', 'site', 'findings', 'procedureDetails', 'anaesthesia', 'complications', 'aftercare']) {
          if (minor[field] !== undefined && typeof minor[field] !== 'string') {
            throw new ValidationError(`Minor procedure field ${field} must be text`);
          }
          if (typeof minor[field] === 'string' && minor[field].length > 10000) {
            throw new ValidationError(`Minor procedure field ${field} exceeds the maximum supported length`);
          }
        }
      } else {
        // Required to complete: indication, consent (or documented emergency exception), outcome and
        // post-op plan. Identity/site checks, allergy review, counts, specimen labelling, handover,
        // pre-op diagnosis and operative site are recorded when known but do not block completion.
        if (record?.consentConfirmed !== true && record?.consentStatus !== 'emergency_exception') {
          throw new ValidationError('Before completing a procedure, record consent or document the emergency exception');
        }
        if (record.consentStatus === 'emergency_exception' && !String(record.consentNotes || '').trim()) {
          throw new ValidationError('Document the reason and circumstances for the emergency consent exception');
        }
        // A count discrepancy that has been recorded is never silently completed over.
        if (record.instrumentCountsStatus === 'discrepancy') {
          throw new ValidationError('Resolve and escalate the instrument/swab/needle count discrepancy before completing the procedure');
        }
        if (!String(record.postOpPlan || '').trim()) {
          throw new ValidationError('Before completing a procedure, record the post-operative care plan');
        }
        if (!String(record.indication || '').trim()) {
          throw new ValidationError('Before completing a procedure, document the clinical indication');
        }
        if (!String(data.outcome || '').trim()) {
          throw new ValidationError('Select and document the theatre procedure outcome before completing the record');
        }
  
      }
    }
    if (data.scheduledDate !== undefined && data.scheduledDate !== null) {
      const scheduledDate = new Date(data.scheduledDate);
      if (Number.isNaN(scheduledDate.getTime())) throw new ValidationError('Procedure scheduled date must be valid');
      updateData.scheduledDate = scheduledDate;
    }
    if (data.duration !== undefined && data.duration !== null && (!Number.isInteger(Number(data.duration)) || Number(data.duration) < 1 || Number(data.duration) > 1440)) throw new ValidationError('Procedure duration must be between 1 and 1440 minutes');
    if (data.bloodLoss !== undefined && data.bloodLoss !== null && (!Number.isInteger(Number(data.bloodLoss)) || Number(data.bloodLoss) < 0 || Number(data.bloodLoss) > 20000)) throw new ValidationError('Blood loss must be between 0 and 20000 mL');
    if (status !== current.status) updateData.status = status;
    if (status === 'in_progress' || status === 'completed') updateData.performedById = actorId;
    if (status === 'completed') updateData.performedAt = new Date();
    // Audit identity and time are authored by the server, never trusted from the browser payload.
    if (data.clinicalRecord !== undefined) {
      const previousClinicalRecord: any = current.clinicalRecord || {};
      const existingAuditLog = Array.isArray(previousClinicalRecord.auditLog) ? previousClinicalRecord.auditLog : [];
      updateData.clinicalRecord = {
        ...previousClinicalRecord,
        ...data.clinicalRecord,
        auditLog: [
          ...existingAuditLog,
          {
            action: status === 'completed' ? 'procedure_completed' : status === 'in_progress' ? 'procedure_documented' : `procedure_${status}`,
            userId: actorId,
            userLabel: actor?.fullName || actor?.username || actorId,
            timestamp: new Date().toISOString(),
          },
        ],
      };
    }
    if (!Object.keys(updateData).length) throw new ValidationError('No procedure changes were provided');
      const changed = await tx.procedure.updateMany({
      where: { id: procedureId, status: current.status },
      data: updateData,
    });
      if (changed.count !== 1) throw new ConflictError('Procedure status changed; refresh and try again');
      const updated = await tx.procedure.findUnique({ where: { id: procedureId } });
      if (!updated) throw new NotFoundError('Procedure', procedureId);
      await appendAuditLogWithinTransaction(tx, {
        entityType: 'Procedure', entityId: procedureId, action: 'update', performedById: actorId,
        previousState: { status: current.status }, newState: { status: updated.status },
        metadata: {
          operation: 'theatre_procedure_update', fromStatus: current.status, toStatus: updated.status,
          changedFields: Object.keys(updateData).filter((field) => !['notes', 'complications', 'outcome', 'anesthesiaNotes', 'intraOperativeNotes', 'postOperativeNotes', 'clinicalRecord'].includes(field)),
          clinicalContentOmitted: ['notes', 'complications', 'outcome', 'anesthesiaNotes', 'intraOperativeNotes', 'postOperativeNotes', 'clinicalRecord'].some((field) => Object.prototype.hasOwnProperty.call(updateData, field)),
        },
      });
      return updated;
    }, { timeout: 15000, maxWait: 5000 });
  }

  async removeProcedure(encounterId: string, procedureId: string, userId?: string) {
    const actorId = userId ? await this.requireActorId(userId) : undefined;
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.procedure.findFirst({
        where: { id: procedureId, attendanceId: encounterId },
        select: { id: true, status: true, scheduledDate: true, duration: true, performedById: true, performedAt: true, createdById: true },
      });
      if (!current) throw new NotFoundError('Procedure in encounter', procedureId);
      if (current.status === 'completed' || current.status === 'cancelled') {
        throw new ConflictError('A completed or already cancelled procedure cannot be removed');
      }
      await this.requireOpenEncounter(encounterId, tx);
      await this.ensureClinicalOrderNotClaimed(tx, 'procedureId', procedureId);
      await this.removeLinkedClinicalBillLine(tx, encounterId, `procedure:${procedureId}`, userId, 'Procedure order removed/cancelled from Medical Entries');
      if (current.status === 'scheduled') {
        const deleted = await tx.procedure.deleteMany({ where: { id: procedureId, attendanceId: encounterId, status: 'scheduled' } });
        if (deleted.count !== 1) throw new ConflictError('Procedure status changed; refresh and try again');
        await appendClinicalRecordAudit(tx, actorId, 'Procedure', procedureId, 'delete', {
          id: current.id, status: current.status, scheduledDate: current.scheduledDate,
          duration: current.duration, performedById: current.performedById,
          performedAt: current.performedAt, createdById: current.createdById,
        }, undefined, { workflow: 'procedure_order_removed' });
        return { id: procedureId, status: 'deleted' as const };
      }
      const cancelled = await tx.procedure.updateMany({
        where: { id: procedureId, attendanceId: encounterId, status: 'in_progress' },
        data: { status: 'cancelled' },
      });
      if (cancelled.count !== 1) throw new ConflictError('Procedure status changed; refresh and try again');
      await appendClinicalRecordAudit(tx, actorId, 'Procedure', procedureId, 'update', {
        id: current.id, status: current.status, scheduledDate: current.scheduledDate,
        duration: current.duration, performedById: current.performedById, performedAt: current.performedAt,
      }, {
        id: current.id, status: 'cancelled', scheduledDate: current.scheduledDate,
        duration: current.duration, performedById: current.performedById, performedAt: current.performedAt,
      }, { workflow: 'procedure_order_cancelled', fromStatus: current.status, toStatus: 'cancelled' });
      return { id: procedureId, status: 'cancelled' as const };
    });
  }

  async addService(encounterId: string, data: any, userId: string) {
    const actorId = await this.requireActorId(userId);
    // Service rendering is a clinical write: reject closed encounters, not merely missing IDs.
    await this.requireOpenEncounter(encounterId);
    if (!data.serviceCatalogId) throw new ValidationError('A service catalog entry is required');
    const quantity = data.quantity === undefined ? 1 : Number(data.quantity);
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      throw new ValidationError('Service quantity must be a positive whole number');
    }
    const service = await this.prisma.serviceCatalog.findUnique({
      where: { id: data.serviceCatalogId },
      select: { id: true, isActive: true },
    });
    if (!service) throw new NotFoundError('Service', data.serviceCatalogId);
    if (!service.isActive) throw new ValidationError('Inactive services cannot be added to an encounter');
    return this.prisma.$transaction(async (tx) => {
      await this.requireOpenEncounter(encounterId, tx);
      const created = await tx.serviceRendered.create({
        data: {
          attendanceId: encounterId,
          serviceItemId: data.serviceCatalogId,
          quantity,
          date: new Date(),
          performedById: actorId,
          notes: data.notes,
        },
      });
      await appendClinicalRecordAudit(tx, actorId, 'ServiceRendered', created.id, 'create', undefined, {
        id: created.id, attendanceId: encounterId, serviceItemId: created.serviceItemId,
        quantity: created.quantity, performedById: actorId,
      }, { workflow: 'encounter_service_added' });
      return created;
    });
  }

  /**
   * Add several services to one encounter in a single write. Picking a block of services
   * used to POST once per item, so the encounter was re-validated and re-read that many
   * times and every intermediate failure left a half-added bill.
   */
  async addServices(encounterId: string, items: any[], userId: string) {
    const actorId = await this.requireActorId(userId);
    await this.requireOpenEncounter(encounterId);
    if (!Array.isArray(items) || items.length === 0) {
      throw new ValidationError('At least one service is required');
    }
    if (items.length > 100) throw new ValidationError('A maximum of 100 services can be added at once');

    const rows: { attendanceId: string; serviceItemId: string; quantity: number; date: Date; performedById: string; notes?: string }[] = [];
    for (const item of items) {
      if (!item?.serviceCatalogId) throw new ValidationError('A service catalog entry is required');
      const quantity = item.quantity === undefined ? 1 : Number(item.quantity);
      if (!Number.isSafeInteger(quantity) || quantity <= 0) {
        throw new ValidationError('Service quantity must be a positive whole number');
      }
      rows.push({
        attendanceId: encounterId,
        serviceItemId: item.serviceCatalogId,
        quantity,
        date: new Date(),
        performedById: actorId,
        notes: item.notes,
      });
    }

    const catalogIds = [...new Set(rows.map((r) => r.serviceItemId))];
    const services = await this.prisma.serviceCatalog.findMany({
      where: { id: { in: catalogIds } },
      select: { id: true, isActive: true },
    });
    const found = new Map(services.map((s) => [s.id, s]));
    for (const id of catalogIds) {
      const service = found.get(id);
      if (!service) throw new NotFoundError('Service', id);
      if (!service.isActive) throw new ValidationError('Inactive services cannot be added to an encounter');
    }

    const created = await this.prisma.$transaction(async (tx) => {
      await this.requireOpenEncounter(encounterId, tx);
      const result = await tx.serviceRendered.createMany({ data: rows });
      await appendClinicalRecordAudit(tx, actorId, 'Attendance', encounterId, 'update', undefined, undefined, {
        workflow: 'encounter_services_bulk_added',
        serviceCount: result.count,
        distinctCatalogueEntries: catalogIds.length,
      });
      return result;
    });
    return { added: created.count };
  }

  async removeService(encounterId: string, serviceRenderedId: string, userId?: string) {
    const actorId = await this.requireActorId(userId || '');
    return this.prisma.$transaction(async (tx) => {
      await this.requireOpenEncounter(encounterId, tx);
      const current = await tx.serviceRendered.findFirst({
        where: { id: serviceRenderedId, attendanceId: encounterId },
        select: { id: true, serviceItemId: true, quantity: true, performedById: true },
      });
      if (!current) throw new NotFoundError('Service rendered in encounter', serviceRenderedId);
      // Preserve the bill trail: a linked unpaid line may be voided atomically,
      // but a paid line requires an explicit refund/credit adjustment first.
      await this.removeLinkedClinicalBillLine(
        tx, encounterId, `service-rendered:${serviceRenderedId}`, actorId,
        'Rendered service removed from Medical Entries',
      );
      const result = await tx.serviceRendered.deleteMany({
        where: { id: serviceRenderedId, attendanceId: encounterId },
      });
      if (result.count !== 1) throw new ConflictError('Rendered service changed; refresh and try again');
      await appendClinicalRecordAudit(tx, actorId, 'ServiceRendered', serviceRenderedId, 'delete', {
        id: current.id, serviceItemId: current.serviceItemId, quantity: current.quantity,
        performedById: current.performedById,
      }, undefined, { workflow: 'encounter_service_removed' });
      return { id: serviceRenderedId, removed: true };
    });
  }

  async getConsumableUses(encounterId: string) {
    await this.requireEncounterId(encounterId);
    const rows = await this.prisma.stockTransaction.findMany({
      where: { reference: encounterId, notes: { startsWith: 'Consumable use:' } },
      include: { StockItem: { select: { id: true, name: true, unitOfMeasure: true } } },
      orderBy: { transactionDate: 'desc' },
    });
    return rows.filter((row: any) => !/^Consumable use: \[(EDITED|DELETED)\]/i.test(String(row.notes || '')));
  }

  private async consumeConsumableStock(tx: any, stockItemId: string, quantity: number, departmentId: string) {
    const item = await tx.stockItem.findUnique({ where: { id: stockItemId } });
    if (!item || !item.isActive || item.isMedication) throw new NotFoundError('Active consumable', stockItemId);
    const batchCount = await tx.stockBatch.count({ where: { stockItemId } });
    const allocations: Array<{ batchId: string; quantity: number }> = [];
    if (batchCount > 0) {
      const batches = await tx.stockBatch.findMany({
        where: { stockItemId, departmentId, wardId: null, isActive: true, expiryDate: { gte: startOfCurrentDay() }, quantity: { gt: 0 } },
        orderBy: [{ expiryDate: 'asc' }, { receivedDate: 'asc' }],
      });
      const available = batches.reduce((sum: number, b: any) => sum + b.quantity, 0);
      if (available < quantity) throw new ValidationError(`Insufficient usable batch stock for ${item.name}. Available: ${available}, requested: ${quantity}`);
      let remaining = quantity;
      for (const batch of batches) {
        if (remaining <= 0) break;
        const move = Math.min(batch.quantity, remaining);
        const result = await tx.stockBatch.updateMany({
          where: { id: batch.id, departmentId, wardId: null, isActive: true, expiryDate: { gte: startOfCurrentDay() }, quantity: { gte: move } },
          data: { quantity: { decrement: move } },
        });
        if (result.count !== 1) throw new ConflictError('Batch stock changed during consumable use; retry the operation');
        allocations.push({ batchId: batch.id, quantity: move });
        remaining -= move;
      }
    }
    const departmentBalance = await decreaseDepartmentStockBalance(tx, stockItemId, departmentId, quantity);
    const changed = await tx.stockItem.updateMany({
      where: { id: stockItemId, isActive: true, isMedication: false, currentStock: { gte: quantity } },
      data: { currentStock: { decrement: quantity } },
    });
    if (changed.count !== 1) throw new ValidationError(`Insufficient hospital-wide stock for ${item.name}`);
    const stock = await tx.stockItem.findUnique({ where: { id: stockItemId }, select: { id: true } });
    if (!stock) throw new NotFoundError('Stock item', stockItemId);
    return { balanceAfter: departmentBalance.quantity, allocations };
  }

  private async restoreConsumableStock(tx: any, stockItemId: string, quantity: number, departmentId: string | null, allocationsValue: any) {
    const allocations = Array.isArray(allocationsValue) ? allocationsValue : [];
    if (allocations.length > 0) {
      const total = allocations.reduce((sum: number, a: any) => sum + Number(a.quantity || 0), 0);
      if (total !== quantity) throw new ValidationError('Saved batch allocation does not match the original quantity; manual reconciliation is required');
      for (const allocation of allocations) {
        const batchId = String(allocation.batchId || '');
        const amount = Number(allocation.quantity);
        if (!batchId || !Number.isSafeInteger(amount) || amount <= 0) throw new ValidationError('Saved batch allocation is invalid');
        const batch = await tx.stockBatch.findUnique({ where: { id: batchId }, select: { id: true, stockItemId: true, departmentId: true, wardId: true } });
        if (!batch || batch.stockItemId !== stockItemId || batch.departmentId !== departmentId || batch.wardId !== null) {
          throw new ValidationError('Original batch location has changed; manual reconciliation is required');
        }
        // Guard the restore with the original item and location. A concurrent transfer
        // must not move the batch between the read above and this quantity increment.
        const restored = await tx.stockBatch.updateMany({
          where: {
            id: batchId,
            stockItemId,
            departmentId: departmentId || null,
            wardId: null,
          },
          data: { quantity: { increment: amount } },
        });
        if (restored.count !== 1) {
          throw new ConflictError('Original batch location changed during consumable reversal; manual reconciliation is required');
        }
      }
    } else if (await tx.stockBatch.count({ where: { stockItemId } }) > 0) {
      throw new ValidationError('This historic use has no saved batch allocation; manual reconciliation is required');
    }
    const departmentBalance = await increaseDepartmentStockBalance(tx, stockItemId, departmentId, quantity);
    await tx.stockItem.update({ where: { id: stockItemId }, data: { currentStock: { increment: quantity } } });
    const stock = await tx.stockItem.findUnique({ where: { id: stockItemId }, select: { id: true } });
    if (!stock) throw new NotFoundError('Stock item', stockItemId);
    return departmentBalance.quantity;
  }

  async recordConsumableUse(encounterId: string, stockItemId: string, quantity: number, notes: string | undefined, userId: string) {
    const actorId = await this.requireActorId(userId);
    await this.requireEncounterId(encounterId);
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      throw new ValidationError('Quantity must be a positive whole number');
    }

    return this.prisma.$transaction(async (tx) => {
      await this.requireOpenEncounter(encounterId, tx);
      const actor = await tx.user.findUnique({ where: { id: actorId }, select: { departmentId: true, role: true } });
      if (!actor?.departmentId) throw new ValidationError('Assign the user to the issuing department before recording consumable use');
      const consumed = await this.consumeConsumableStock(tx, stockItemId, quantity, actor.departmentId);

      const movement = await tx.stockTransaction.create({
        data: {
          stockItemId,
          transactionType: 'sale',
          quantity,
          balanceAfter: consumed.balanceAfter,
          reference: encounterId,
          departmentId: actor.departmentId,
          batchAllocations: consumed.allocations as any,
          notes: `Consumable use: ${notes?.trim() || 'Used during encounter'}`,
          performedBy: actorId,
        },
        include: { StockItem: { select: { id: true, name: true, unitOfMeasure: true } } },
      });
      await appendStockMovementAudit(tx, 'create', actorId, movement, undefined, { workflow: 'consumable_use' });
      return movement;
    });
  }

  async updateConsumableUse(encounterId: string, transactionId: string, stockItemId: string, quantity: number, notes: string | undefined, userId: string) {
    const actorId = await this.requireActorId(userId);
    await this.requireEncounterId(encounterId);
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      throw new ValidationError('Quantity must be a positive whole number');
    }

    return this.prisma.$transaction(async (tx) => {
      await this.requireOpenEncounter(encounterId, tx);
      const previous = await tx.stockTransaction.findFirst({
        where: {
          id: transactionId,
          reference: encounterId,
          notes: { startsWith: 'Consumable use:' },
          NOT: [
            { notes: { startsWith: 'Consumable use: [EDITED]' } },
            { notes: { startsWith: 'Consumable use: [DELETED]' } },
          ],
        },
      });
      if (!previous) throw new NotFoundError('Consumable use', transactionId);
      const claimed = await tx.stockTransaction.updateMany({
        where: {
          id: previous.id,
          reference: encounterId,
          notes: { startsWith: 'Consumable use:' },
          NOT: [
            { notes: { startsWith: 'Consumable use: [EDITED]' } },
            { notes: { startsWith: 'Consumable use: [DELETED]' } },
          ],
        },
        data: { notes: `Consumable use edit in progress: ${previous.id}` },
      });
      if (claimed.count !== 1) throw new ConflictError('This consumable use has already been changed');
      const actor = await tx.user.findUnique({ where: { id: actorId }, select: { departmentId: true, role: true } });
      if (!actor?.departmentId) throw new ValidationError('Assign the user to the issuing department before recording consumable use');
      if (!['admin', 'super_admin'].includes(String(actor.role).toLowerCase()) && previous.departmentId !== actor.departmentId) throw new ValidationError('You can only edit consumable use recorded by your own department');
      const previousBalance = await this.restoreConsumableStock(tx, previous.stockItemId, previous.quantity, previous.departmentId, previous.batchAllocations);
      const consumed = await this.consumeConsumableStock(tx, stockItemId, quantity, actor.departmentId);
      await tx.stockTransaction.update({
        where: { id: previous.id },
        data: { notes: `Consumable use: [EDITED] ${previous.notes?.replace(/^Consumable use:\s*/, '') || ''}` },
      });
      await appendStockMovementAudit(tx, 'update', actorId, previous, undefined, { workflow: 'consumable_use_edit', fieldsChanged: ['notes'] });
      const reversalMovement = await tx.stockTransaction.create({
        data: {
          stockItemId: previous.stockItemId,
          transactionType: 'adjustment',
          quantity: previous.quantity,
          balanceAfter: previousBalance,
          reference: encounterId,
          departmentId: previous.departmentId,
          batchAllocations: previous.batchAllocations as any,
          notes: `Consumable use edit reversal: ${previous.id}`,
          performedBy: actorId,
        },
      });
      await appendStockMovementAudit(tx, 'create', actorId, reversalMovement, undefined, { workflow: 'consumable_use_edit_reversal' });

      const replacementMovement = await tx.stockTransaction.create({
        data: {
          stockItemId,
          transactionType: 'sale',
          quantity,
          balanceAfter: consumed.balanceAfter,
          reference: encounterId,
          departmentId: actor.departmentId,
          batchAllocations: consumed.allocations as any,
          notes: `Consumable use: ${notes?.trim() || 'Used during encounter'}`,
          performedBy: actorId,
        },
        include: { StockItem: { select: { id: true, name: true, unitOfMeasure: true } } },
      });
      await appendStockMovementAudit(tx, 'create', actorId, replacementMovement, undefined, { workflow: 'consumable_use_edit_replacement' });
      return replacementMovement;
    });
  }

  async deleteConsumableUse(encounterId: string, transactionId: string, userId: string) {
    const actorId = await this.requireActorId(userId);
    await this.requireEncounterId(encounterId);

    return this.prisma.$transaction(async (tx) => {
      await this.requireOpenEncounter(encounterId, tx);
      const use = await tx.stockTransaction.findFirst({
        where: {
          id: transactionId,
          reference: encounterId,
          notes: { startsWith: 'Consumable use:' },
          NOT: [
            { notes: { startsWith: 'Consumable use: [EDITED]' } },
            { notes: { startsWith: 'Consumable use: [DELETED]' } },
          ],
        },
      });
      if (!use) throw new NotFoundError('Consumable use', transactionId);
      const claimed = await tx.stockTransaction.updateMany({
        where: {
          id: use.id,
          reference: encounterId,
          notes: { startsWith: 'Consumable use:' },
          NOT: [
            { notes: { startsWith: 'Consumable use: [EDITED]' } },
            { notes: { startsWith: 'Consumable use: [DELETED]' } },
          ],
        },
        data: { notes: `Consumable use deletion in progress: ${use.id}` },
      });
      if (claimed.count !== 1) throw new ConflictError('This consumable use has already been changed');
      const actor = await tx.user.findUnique({ where: { id: actorId }, select: { departmentId: true, role: true } });
      if (!actor) throw new UnauthorizedError('Active user could not be verified');
      if (!['admin', 'super_admin'].includes(String(actor.role).toLowerCase()) && use.departmentId !== actor.departmentId) throw new ValidationError('You can only delete consumable use recorded by your own department');
      const restoredBalance = await this.restoreConsumableStock(tx, use.stockItemId, use.quantity, use.departmentId, use.batchAllocations);
      await tx.stockTransaction.update({
        where: { id: use.id },
        data: { notes: `Consumable use: [DELETED] ${use.notes?.replace(/^Consumable use:\s*/, '') || ''}` },
      });
      await appendStockMovementAudit(tx, 'update', actorId, use, undefined, { workflow: 'consumable_use_delete', fieldsChanged: ['notes'] });
      const reversalMovement = await tx.stockTransaction.create({
        data: {
          stockItemId: use.stockItemId,
          transactionType: 'adjustment',
          quantity: use.quantity,
          balanceAfter: restoredBalance,
          reference: encounterId,
          departmentId: use.departmentId,
          batchAllocations: use.batchAllocations as any,
          notes: `Consumable use deletion reversal: ${use.id}`,
          performedBy: actorId,
        },
      });
      await appendStockMovementAudit(tx, 'create', actorId, reversalMovement, undefined, { workflow: 'consumable_use_delete_reversal' });
      return reversalMovement;
    });
  }

  // ============================================
  // ADMISSION & DISCHARGE (IPD/DAYCASE)
  // ============================================

  async createFormalAdmission(data: any, userId: string) {
    const actorId = await this.requireActorId(userId);
    return this.prisma.$transaction(async (tx) => {
      const admission = await tx.admission.create({
        data: { attendanceId: data.attendanceId, admissionNumber: getCounterService().nextAdmissionNumber(), admissionType: data.admissionType || 'emergency', admissionSource: data.admissionSource || 'opd' }
      });
      await tx.attendance.update({ where: { id: data.attendanceId }, data: { status: 'admitted', bedId: data.bedId, wardId: data.wardId } });
      await appendClinicalRecordAudit(tx, actorId, 'Admission', admission.id, 'create', undefined, {
        id: admission.id,
        attendanceId: admission.attendanceId,
        admissionNumber: admission.admissionNumber,
        admissionType: admission.admissionType,
        admissionSource: admission.admissionSource,
      }, { workflow: 'formal_admission_created' });
      return admission;
    });
  }

  // ============================================
  // ADMISSIONS
  // ============================================

  /** Relations loaded for admission lists. */
  private admissionListInclude() {
    return {
      attendance: {
        // The list never shows the clinical write-up (history, examination, assessment, plan).
        // Those columns made each page of 100 admissions ~670 KB; the details page loads the
        // full attendance on its own.
        omit: {
          historyPresentingComplaint: true,
          reviewOfSystems: true,
          physicalExamination: true,
          physicalExamStructured: true,
          assessment: true,
          treatmentPlan: true,
          allergyReviewNotes: true,
          clinicalNotes: true,
        },
        include: {
          Patient: { select: { id: true, surname: true, otherNames: true, folderNumber: true, imageUrl: true, contact: true, gender: true, dateOfBirth: true, paymentMode: true } },
          Ward: { select: { id: true, wardName: true, wardType: true } },
          Bed: { select: { id: true, bedNumber: true, isOccupied: true, Ward: { select: { id: true, wardName: true, wardType: true } } } },
          Vitals: { orderBy: { recordedAt: 'desc' as const }, take: 1, select: { recordedAt: true } },
          _count: { select: { Vitals: true, AttendanceDiagnosis: true } }
        }
      }
    };
  }

  /** Relations loaded for a single admission (details page). */
  private admissionDetailInclude() {
    return {
      attendance: {
        include: {
          Patient: { select: { id: true, surname: true, otherNames: true, folderNumber: true, imageUrl: true, contact: true, gender: true, dateOfBirth: true, paymentMode: true } },
          Ward: { select: { id: true, wardName: true, wardType: true } },
          Bed: { select: { id: true, bedNumber: true, isOccupied: true, Ward: { select: { id: true, wardName: true, wardType: true } } } },
          AttendanceDiagnosis: { include: { Diagnosis: true }, orderBy: { date: 'asc' as const } },
          Vitals: { orderBy: { recordedAt: 'desc' as const }, take: 5 },
          _count: { select: { Vitals: true, AttendanceDiagnosis: true } }
        }
      }
    };
  }

  /**
   * Returns the admission plus the flattened fields the frontend reads
   * (patient / ward / bed, status, and the observation-list fields).
   */
  private shapeAdmission(a: any) {
    const att = a.attendance;
    const patient = att?.Patient ?? null;
    const bed = att?.Bed ?? null;
    const ward = att?.Ward ?? bed?.Ward ?? null;
    const hours = Math.max(0, Math.floor((Date.now() - new Date(a.admissionDate).getTime()) / 3_600_000));

    return {
      ...a,
      status: a.status === 'cancelled' ? 'cancelled' : (a.dischargeDate ? 'discharged' : 'active'),
      patient, ward, bed,
      // Flattened fields used by the detention / observation list
      attendanceNumber: att?.attendanceNumber,
      patientId: att?.patientId,
      Patient: patient, Ward: ward, Bed: bed,
      patientName: patient ? `${patient.surname} ${patient.otherNames}`.trim() : undefined,
      folderNumber: patient?.folderNumber,
      gender: patient?.gender,
      wardName: ward?.wardName,
      bedNumber: bed?.bedNumber,
      observationHours: hours,
      vitalsCount: att?._count?.Vitals ?? 0,
      diagnosisCount: att?._count?.AttendanceDiagnosis ?? 0,
      lastVitalsAt: att?.Vitals?.[0]?.recordedAt ?? null,
      readyForDecision: !a.dischargeDate && a.status !== 'cancelled' && hours >= 24,
      requiresIPDDecision: !a.dischargeDate && a.status !== 'cancelled' && hours >= 48,
      observationStage: hours >= 48 ? 'ipd_decision_required' : hours >= 24 ? 'clinical_review_due' : 'within_observation_period'
    };
  }

  private isTrue(v: any) { return v === true || v === 'true'; }

  private buildAdmissionWhere(filters: any) {
    const where: any = {};

    if (filters.status === 'active') { where.status = 'active'; where.dischargeDate = null; }
    else if (filters.status === 'discharged') { where.status = { not: 'cancelled' }; where.dischargeDate = { not: null }; }

    if (filters.admissionType) where.admissionType = filters.admissionType;
    else if (this.isTrue(filters.excludeDetention)) where.admissionType = { not: 'detention_observation' };

    if (filters.wardId) {
      where.attendance = { OR: [{ wardId: filters.wardId }, { Bed: { wardId: filters.wardId } }] };
    }

    // Optional admission-date window, so a screen showing "today" need not download the history.
    const from = filters.admittedFrom ? new Date(filters.admittedFrom) : null;
    const to = filters.admittedTo ? new Date(filters.admittedTo) : null;
    if (from && !isNaN(from.getTime())) where.admissionDate = { ...(where.admissionDate || {}), gte: from };
    if (to && !isNaN(to.getTime())) where.admissionDate = { ...(where.admissionDate || {}), lte: to };

    if (this.isTrue(filters.readyForDecision)) {
      const hours = Number(filters.observationHours) > 0 ? Number(filters.observationHours) : 24;
      const cutoff = new Date(Date.now() - hours * 3_600_000);
      const current = where.admissionDate?.lte;
      where.admissionDate = { ...(where.admissionDate || {}), lte: current && current < cutoff ? current : cutoff };
    }
    return where;
  }

  private pageParams(filters: any) {
    const page = Math.max(1, Number(filters?.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(filters?.limit) || 20));
    return { page, limit, skip: (page - 1) * limit };
  }

  async getAllAdmissions(filters: any) {
    const { page, limit, skip } = this.pageParams(filters);
    const where = this.buildAdmissionWhere(filters);

    const [rows, total] = await Promise.all([
      this.prisma.admission.findMany({
        where,
        include: this.admissionListInclude(),
        orderBy: [{ admissionDate: 'desc' }, { id: 'asc' }],
        skip,
        take: limit
      }),
      this.prisma.admission.count({ where })
    ]);

    return { data: rows.map((r: any) => this.shapeAdmission(r)), total, page, limit };
  }

  async getAdmissionStatistics() {
    const activeWhere = { status: 'active', dischargeDate: null };
    const validWhere = { status: { not: 'cancelled' } };
    const dischargedWhere = { status: { not: 'cancelled' }, dischargeDate: { not: null } };

    const [total, active, discharged, typeGroups, activeRows] = await Promise.all([
      this.prisma.admission.count({ where: validWhere }),
      this.prisma.admission.count({ where: activeWhere }),
      this.prisma.admission.count({ where: dischargedWhere }),
      this.prisma.admission.groupBy({
        by: ['admissionType'],
        where: validWhere,
        _count: { _all: true },
      }),
      this.prisma.admission.findMany({
        where: activeWhere,
        select: {
          attendance: {
            select: {
              Ward: { select: { wardName: true } },
              Bed: { select: { Ward: { select: { wardName: true } } } },
            },
          },
        },
      }),
    ]);

    const byWard: Record<string, number> = {};
    for (const admission of activeRows as any[]) {
      const wardName = admission.attendance?.Ward?.wardName
        || admission.attendance?.Bed?.Ward?.wardName
        || 'Unassigned';
      byWard[wardName] = (byWard[wardName] || 0) + 1;
    }

    const byType: Record<string, number> = {};
    for (const group of typeGroups as any[]) {
      byType[group.admissionType] = group._count._all;
    }

    return { total, active, discharged, byWard, byType };
  }

  /** Active observation patients that have been under observation for `hours` or more. */
  async countReadyForDecision(hours = 24) {
    return this.prisma.admission.count({
      where: {
        status: 'active',
        dischargeDate: null,
        admissionType: 'detention_observation',
        admissionDate: { lte: new Date(Date.now() - hours * 3_600_000) },
        attendance: { is: { status: 'admitted' } }
      }
    });
  }

  async getAdmissionById(id: string) {
    const admission = await this.prisma.admission.findUnique({
      where: { id },
      include: this.admissionDetailInclude()
    });
    return admission ? this.shapeAdmission(admission) : null;
  }

  async getAdmissionsByPatientId(patientId: string, filters: any = {}) {
    const { page, limit, skip } = this.pageParams(filters);
    const where = { attendance: { patientId } };

    const [rows, total] = await Promise.all([
      this.prisma.admission.findMany({
        where,
        include: this.admissionListInclude(),
        orderBy: [{ admissionDate: 'desc' }, { id: 'asc' }],
        skip,
        take: limit
      }),
      this.prisma.admission.count({ where })
    ]);

    return { data: rows.map((r: any) => this.shapeAdmission(r)), total, page, limit };
  }

  async updateAdmission(id: string, data: any, userId: string) {
    const actorId = await this.requireActorId(userId);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.admission.findUnique({
        where: { id },
        include: { attendance: { select: { id: true, bedId: true, wardId: true, status: true } } },
      });
      if (!existing) throw new NotFoundError('Admission', id);

      const update: any = {};
      if (data.admissionType) {
        const allowed = ['elective', 'emergency', 'transfer', 'detention_observation'];
        if (!allowed.includes(data.admissionType)) {
          throw new ValidationError(`admissionType must be one of: ${allowed.join(', ')}`);
        }
        update.admissionType = data.admissionType;
      }
      if (data.admissionSource) {
        const allowed = ['home', 'referral', 'another_facility', 'opd', 'emergency'];
        if (!allowed.includes(data.admissionSource)) {
          throw new ValidationError(`admissionSource must be one of: ${allowed.join(', ')}`);
        }
        update.admissionSource = data.admissionSource;
      }
      if (data.dischargeStatus) {
        const allowed = ['home', 'transfer', 'expired', 'against_medical_advice'];
        if (!allowed.includes(data.dischargeStatus)) {
          throw new ValidationError(`dischargeStatus must be one of: ${allowed.join(', ')}`);
        }
        update.dischargeStatus = data.dischargeStatus;
      }

      const isDischargeRequest = data.dischargeDate !== undefined && data.dischargeDate !== null && data.dischargeDate !== '';
      let dischargeDate: Date | undefined;
      if (isDischargeRequest) {
        dischargeDate = new Date(data.dischargeDate);
        if (Number.isNaN(dischargeDate.getTime())) throw new ValidationError('A valid discharge date is required');
        if (existing.dischargeDate) {
          throw new ConflictError('This admission has already been discharged');
        }
        const terminalStatuses = ['discharged', 'referred', 'absconded', 'completed', 'cancelled'];
        if (terminalStatuses.includes(existing.attendance.status)) {
          throw new ConflictError(`Cannot discharge an encounter already marked "${existing.attendance.status}"`);
        }

        // Claim the encounter transition first, conditionally. The admission update and
        // bed release below share this transaction, so any conflict rolls the whole change back.
        const transition = await tx.attendance.updateMany({
          where: { id: existing.attendanceId, status: existing.attendance.status },
          data: { status: 'discharged', bedId: null, updatedById: userId },
        });
        if (transition.count !== 1) {
          throw new ConflictError('The encounter changed while discharge was being saved. Refresh and try again.');
        }
        update.dischargeDate = dischargeDate;
        update.dischargeStatus = data.dischargeStatus || 'home';
      }

      // The Admission table has no dischargeSummary column: preserve it as a daily note.
      let notes: any[] = Array.isArray(existing.dailyNotes) ? [...(existing.dailyNotes as any[])] : [];
      if (Array.isArray(data.dailyNotes)) notes = data.dailyNotes;
      if (data.dischargeSummary) {
        notes.push({
          id: `discharge-summary-${id}-${Date.now()}`,
          noteType: 'discharge_summary',
          notes: data.dischargeSummary,
          recordedBy: userId,
          recordedAt: new Date().toISOString(),
        });
      }
      if (isDischargeRequest) {
        notes.push({
          id: `discharge-${id}-${dischargeDate!.getTime()}`,
          noteType: 'discharge',
          notes: `Discharged. Summary: ${data.dischargeSummary || 'None'}`,
          recordedBy: userId,
          recordedAt: new Date().toISOString(),
        });
      }
      if (Array.isArray(data.dailyNotes) || data.dischargeSummary || isDischargeRequest) update.dailyNotes = notes;

      let updated: any;
      if (isDischargeRequest) {
        const changed = await tx.admission.updateMany({
          where: { id, dischargeDate: null },
          data: update,
        });
        if (changed.count !== 1) {
          throw new ConflictError('The admission was changed by another request. Refresh and try again.');
        }
        updated = await tx.admission.findUniqueOrThrow({ where: { id } });
        await releaseBedForAttendance(tx, { id: existing.attendanceId, bedId: existing.attendance?.bedId });
      } else {
        updated = await tx.admission.update({ where: { id }, data: update });
      }
      await appendClinicalRecordAudit(tx, actorId, 'Admission', id, 'update', {
        id: existing.id,
        admissionType: existing.admissionType,
        admissionSource: existing.admissionSource,
        dischargeDate: existing.dischargeDate ?? null,
        dischargeStatus: existing.dischargeStatus ?? null,
      }, {
        id: updated.id,
        admissionType: updated.admissionType,
        admissionSource: updated.admissionSource,
        dischargeDate: updated.dischargeDate ?? null,
        dischargeStatus: updated.dischargeStatus ?? null,
      }, {
        workflow: isDischargeRequest ? 'admission_discharged' : 'admission_updated',
        changedFields: Object.keys(update).filter((field) => field !== 'dailyNotes'),
        dailyNotesChanged: Object.prototype.hasOwnProperty.call(update, 'dailyNotes'),
        narrativeContentOmitted: true,
      });
      return updated;
    });
  }

  /**
   * Cancel an admission that was entered in error before inpatient care began.
   * Keep the row and a cancellation audit note; never hard-delete clinical history.
   */
  async deleteAdmission(id: string, userId?: string, reason?: string) {
    const cancellationReason = typeof reason === 'string' ? reason.trim() : '';
    if (cancellationReason.length < 5) {
      throw new ValidationError('A cancellation reason of at least 5 characters is required');
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.admission.findUnique({
        where: { id },
        include: {
          attendance: {
            select: {
              id: true, bedId: true, wardId: true, status: true, encounterCategory: true,
              _count: {
                select: {
                  nursingNotes: true, nursingTasks: true, WardChargeRecord: true,
                  deliveryRecords: true, proformaInvoices: true,
                },
              },
            },
          },
          _count: {
            select: {
              bills: true, nursingNotes: true, nursingTasks: true,
              deliveryRecords: true, proformaInvoices: true,
            },
          },
        },
      });
      if (!existing) throw new NotFoundError('Admission', id);
      if (existing.status === 'cancelled') {
        throw new ConflictError('This admission has already been cancelled');
      }
      if (existing.dischargeDate || ['discharged', 'referred', 'absconded', 'completed', 'cancelled'].includes(existing.attendance.status)) {
        throw new ConflictError('A discharged or closed admission cannot be cancelled. Preserve its recorded outcome.');
      }
      if (existing._count.bills > 0 || existing._count.nursingNotes > 0 || existing._count.nursingTasks > 0 ||
          existing._count.deliveryRecords > 0 || existing._count.proformaInvoices > 0 ||
          existing.attendance._count.nursingNotes > 0 || existing.attendance._count.nursingTasks > 0 ||
          existing.attendance._count.WardChargeRecord > 0 || existing.attendance._count.deliveryRecords > 0 ||
          existing.attendance._count.proformaInvoices > 0) {
        throw new ConflictError('This admission has related billing or inpatient-care records. Do not cancel it; use the appropriate discharge or approved correction workflow.');
      }
      if (!['pending', 'admitted'].includes(existing.attendance.status)) {
        throw new ConflictError(`Admission cannot be cancelled from attendance status "${existing.attendance.status}"`);
      }

      // Claim the attendance transition conditionally so a concurrent discharge or
      // bed move causes the whole cancellation transaction to roll back.
      const attendanceTransition = await tx.attendance.updateMany({
        where: {
          id: existing.attendanceId,
          status: existing.attendance.status,
          bedId: existing.attendance.bedId,
        },
        data: {
          status: 'pending',
          encounterCategory: 'opd',
          bedId: null,
          wardId: null,
          ...(userId ? { updatedById: userId } : {}),
        },
      });
      if (attendanceTransition.count !== 1) {
        throw new ConflictError('The attendance changed while cancellation was being saved. Refresh and try again.');
      }

      const notes = Array.isArray(existing.dailyNotes) ? [...(existing.dailyNotes as any[])] : [];
      notes.push({
        id: `admission-cancelled-${id}-${Date.now()}`,
        noteType: 'admission_cancelled',
        reason: cancellationReason,
        recordedBy: userId || null,
        recordedAt: new Date().toISOString(),
      });
      const cancelled = await tx.admission.updateMany({
        where: { id, status: 'active', dischargeDate: null },
        data: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledById: userId || null,
          cancellationReason,
          dailyNotes: notes,
        },
      });
      if (cancelled.count !== 1) {
        throw new ConflictError('The admission changed while cancellation was being saved. Refresh and try again.');
      }

      await releaseBedForAttendance(tx, { id: existing.attendanceId, bedId: existing.attendance.bedId });
      return { id, status: 'cancelled', attendanceStatus: 'pending', encounterCategory: 'opd' };
    });
  }

  async addDailyNotes(admissionId: string, data: any, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const admission = await tx.admission.findUnique({
        where: { id: admissionId },
        include: { attendance: { select: { id: true, status: true } } },
      });
      if (!admission) throw new NotFoundError('Admission', admissionId);

      const terminalStatuses = ['discharged', 'referred', 'absconded', 'completed', 'cancelled'];
      if (admission.dischargeDate || terminalStatuses.includes(String(admission.attendance?.status))) {
        throw new ConflictError('Daily notes cannot be added to a closed admission');
      }

      const notes = Array.isArray(admission.dailyNotes) ? [...(admission.dailyNotes as any[])] : [];
      const note = { id: `note_${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, ...data, recordedBy: userId, recordedAt: new Date() };
      notes.push(note);

      const updated = await tx.admission.update({ where: { id: admissionId }, data: { dailyNotes: notes } });
      await appendClinicalRecordAudit(tx, userId, 'AdmissionDailyNote', note.id, 'create', undefined, {
        admissionId,
        attendanceId: admission.attendance?.id ?? null,
        dailyNoteCount: notes.length,
        recordedAt: note.recordedAt.toISOString(),
        contentRecorded: true,
      }, { workflow: 'inpatient_daily_note_created', clinicalNarrativeOmitted: true });
      return { note, admission: updated };
    }, { isolationLevel: 'Serializable' });
  }

  async dischargeFromEncounter(encounterId: string, data: any, userId: string) {
    const encounter = await this.prisma.attendance.findUnique({
      where: { id: encounterId },
      select: { id: true, Admission: { select: { id: true } } },
    });
    if (!encounter) throw new NotFoundError('Encounter', encounterId);
    if (!encounter.Admission) {
      throw new ConflictError('This encounter has no admission record to discharge. Use the appropriate encounter workflow.');
    }

    // Keep the discharge endpoint on the same guarded transactional path as admission
    // updates so attendance status, admission dates, bed release, and summary notes stay in sync.
    const dischargeDate = data.dischargeDate || new Date();
    const admission = await this.updateAdmission(encounter.Admission.id, {
      dischargeDate,
      dischargeStatus: data.dischargeStatus || 'home',
      dischargeSummary: data.dischargeSummary,
    }, userId);

    return { message: 'Patient discharged successfully', dischargeDate: admission.dischargeDate, admission };
  }

  async getBedOccupancy() {
    const beds = await this.prisma.bed.findMany({ include: { Ward: true } });
    const activeAttendances = await this.getModel().findMany({ where: { status: 'admitted', bedId: { not: null } }, include: { Patient: true, Bed: { include: { Ward: true } } } });
    
    return {
      data: activeAttendances.map((a: any) => ({ bed: a.Bed?.bedNumber, ward: a.Bed?.Ward?.wardName, patient: `${a.Patient.surname} ${a.Patient.otherNames}` })),
      summary: { totalBeds: beds.length, occupied: activeAttendances.length, available: beds.length - activeAttendances.length }
    };
  }

  async getEncounterStats(dateFrom?: Date, dateTo?: Date) {
    const where: any = {};
    if (dateFrom || dateTo) {
      where.dateTime = {};
      if (dateFrom) where.dateTime.gte = dateFrom;
      if (dateTo) where.dateTime.lte = dateTo;
    }
    return this.getModel().groupBy({ by: ['attendanceType', 'status'], where, _count: { id: true } });
  }

  // ============================================
  // WORKLISTS (Your brilliant logic, preserved exactly)
  // ============================================

  /**
   * A visit belongs to either a registered patient or a counter customer — a self-pay
   * walk-in who buys drugs or has one lab test or scan done and is deliberately kept out
   * of the patient register. Every worklist has to name both, or the first counter ticket
   * in the queue crashes the list that all the clinicians read.
   */
  private displayIdentity(row: any): {
    patientId: string | null;
    attendanceNumber: string;
    attendanceDateTime: any;
    attendanceStatus: string;
    patient: { name: string; age: number | null; gender: string | null; folderNumber: string | null; imageUrl: string | null; isCounter: boolean };
  } {
    const identity = {
      attendanceNumber: row?.attendanceNumber || '',
      attendanceDateTime: row?.dateTime ?? null,
      attendanceStatus: row?.status || '',
    };
    const patient = row?.Patient;
    if (patient) {
      return {
        ...identity,
        patientId: row.patientId ?? patient.id ?? null,
        patient: {
          name: `${patient.surname} ${patient.otherNames || ''}`.trim(),
          age: patient.dateOfBirth ? this.calculateAge(patient.dateOfBirth) : null,
          gender: patient.gender ?? null,
          folderNumber: patient.folderNumber ?? null,
          imageUrl: patient.imageUrl ?? null,
          isCounter: false,
        },
      };
    }
    return {
      ...identity,
      patientId: null,
      patient: {
        name: row?.CounterClient?.name || 'Counter customer',
        age: row?.CounterClient?.ageYears ?? null,
        gender: null,
        folderNumber: null,
        imageUrl: null,
        isCounter: true,
      },
    };
  }

  /**
   * The where-clause behind every attendance queue. `view` decides which statuses count as work;
   * an explicit date range always filters on the visit date, because that is the column the desk
   * reads. Without one, the completed view means "closed today" and the outstanding view means
   * "closed in the last month" — a visit opened last year and closed this morning is still
   * yesterday's work, so it is dated by when it was closed, not when it started.
   */
  private attendanceQueueWhere(
    view: 'pending' | 'in_progress' | 'completed',
    query: WorklistQuery,
    extra: any = {},
  ): any {
    const where: any = { ...extra };
    if (view === 'in_progress') return { ...where, id: '__no_persisted_task_progress__' };
    const range: any = {};
    if (query.dateFrom) range.gte = query.dateFrom;
    if (query.dateTo) range.lte = query.dateTo;

    if (view === 'pending') {
      where.status = { in: ['pending', 'in_progress', 'admitted'] };
      if (Object.keys(range).length) where.dateTime = range;
      return where;
    }

    where.status = { in: CLOSED_ATTENDANCE_STATUSES };
    if (Object.keys(range).length) {
      where.dateTime = range;
    } else if (view === 'completed') {
      where.updatedAt = { gte: startOfCurrentDay() };
    } else {
      where.updatedAt = { gte: daysAgo(WORKLIST_OPEN_DAYS) };
    }

    return where;
  }

  /** Date filters for item queues use the timestamp of the requested work, never the parent visit. */
  private workItemDateWhere(query: WorklistQuery, field: 'requestedAt' | 'prescribedAt' | 'dispensedAt' | 'dispensingStartedAt' | 'createdAt' | 'updatedAt'): Record<string, any> {
    const range: Record<string, Date> = {};
    if (query.dateFrom) range.gte = query.dateFrom;
    if (query.dateTo) range.lte = query.dateTo;
    return Object.keys(range).length ? { [field]: range } : {};
  }

  /** Read the queue from the newest visits down, then rank it in memory — the ranking is clinical, not columnar. */
  private async findQueueAttendances(where: any, include: any) {
    return this.getModel().findMany({ where, include, orderBy: { dateTime: 'desc' }, take: WORKLIST_ROW_LIMIT });
  }

  async startVitalsTask(attendanceId: string, userId: string) {
    const actorId = await this.requireActorId(userId);
    return this.prisma.$transaction(async (tx) => {
      const attendance = await tx.attendance.findUnique({
        where: { id: attendanceId },
        select: { id: true, status: true, vitalsStartedAt: true },
      });
      if (!attendance) throw new NotFoundError('Encounter', attendanceId);
      if (attendance.status === 'cancelled') throw new ConflictError('Vitals cannot be started for a cancelled attendance');

      const completedToday = await tx.vitals.findFirst({
        where: { attendanceId },
        select: { id: true },
      });
      if (completedToday) return attendance;
      if (attendance.vitalsStartedAt) return attendance;

      const startedAt = new Date();
      const claimed = await tx.attendance.updateMany({
        where: { id: attendanceId, status: { not: 'cancelled' }, vitalsStartedAt: null },
        data: { vitalsStartedAt: startedAt, vitalsStartedById: actorId },
      });
      if (claimed.count !== 1) {
        const latest = await tx.attendance.findUnique({ where: { id: attendanceId }, select: { id: true, status: true, vitalsStartedAt: true } });
        if (latest?.vitalsStartedAt) return latest;
        throw new ConflictError('The vitals task changed in another session; refresh the waiting list');
      }

      const updated = await tx.attendance.findUnique({
        where: { id: attendanceId },
        select: { id: true, status: true, vitalsStartedAt: true },
      });
      if (!updated) throw new NotFoundError('Encounter', attendanceId);
      await appendClinicalRecordAudit(tx, actorId, 'Attendance', attendanceId, 'update',
        { vitalsStartedAt: null },
        { vitalsStartedAt: startedAt, vitalsStartedById: actorId },
        { workflow: 'vitals_task_started' });
      return updated;
    });
  }

  async getVitalsWorklist(query: WorklistQuery = {}): Promise<any> {
    const today = new Date(); today.setUTCHours(0, 0, 0, 0);
    const view = query.view || 'pending';
    const recordedRange: any = {};
    if (query.dateFrom) recordedRange.gte = query.dateFrom;
    if (query.dateTo) recordedRange.lte = query.dateTo;
    if (view === 'completed' && !Object.keys(recordedRange).length) recordedRange.gte = today;
    const startedRange: any = {};
    if (query.dateFrom) startedRange.gte = query.dateFrom;
    if (query.dateTo) startedRange.lte = query.dateTo;

    // A saved vitals reading completes the task; an explicit start event makes it In Progress.
    // Attendance closure does not erase unfinished vitals work.
    const where: any = {
      encounterCategory: { in: ['opd', 'ipd', 'daycase'] },
      attendanceType: { not: 'walk_in' },
      status: { not: 'cancelled' },
    };
    if (view === 'completed') {
      where.Vitals = { some: { recordedAt: recordedRange } };
    } else if (view === 'in_progress') {
      where.vitalsStartedAt = Object.keys(startedRange).length ? startedRange : { not: null };
      where.NOT = { Vitals: { some: {} } };
    } else {
      where.vitalsStartedAt = null;
      where.NOT = { Vitals: { some: {} } };
      if (query.dateFrom || query.dateTo) {
        const visitRange: any = {};
        if (query.dateFrom) visitRange.gte = query.dateFrom;
        if (query.dateTo) visitRange.lte = query.dateTo;
        where.dateTime = visitRange;
      }
    }

    const activeAttendances = await this.findQueueAttendances(
      where,
      {
        Patient: { select: { id: true, surname: true, otherNames: true, dateOfBirth: true, gender: true, folderNumber: true, imageUrl: true } },
        CounterClient: { select: { name: true, ageYears: true } },
        Bed: { include: { Ward: true } },
        Vitals: { where: view === 'completed' ? { recordedAt: recordedRange } : {}, orderBy: { recordedAt: 'desc' }, take: 1 },
      },
    );
    activeAttendances.sort((a: any, b: any) => compareAttendanceQueueRows(a, b));

    const processedItems = activeAttendances.map((attendance: any) => {
      const identity = this.displayIdentity(attendance);
      const lastVitals = attendance.Vitals?.[0];
      const hasVitalsToday = Boolean(lastVitals);
      const waitAnchor = view === 'in_progress' && attendance.vitalsStartedAt ? attendance.vitalsStartedAt : attendance.dateTime;
      const waitTime = hasVitalsToday ? 0 : Math.floor((Date.now() - new Date(waitAnchor).getTime()) / 60000);
      let priority: 'routine' | 'urgent' | 'stat' = 'routine';
      if (!hasVitalsToday) { const waitHours = waitTime / 60; if (waitHours > 48) priority = 'stat'; else if (waitHours > 24) priority = 'urgent'; }

      return {
        id: attendance.id, patientId: identity.patientId, attendanceId: attendance.id,
        attendanceNumber: identity.attendanceNumber,
        attendanceDateTime: identity.attendanceDateTime,
        queueRank: attendanceQueueRank(attendance),
        attendanceStatus: identity.attendanceStatus,
        vitalsStartedAt: attendance.vitalsStartedAt ?? null,
        patient: identity.patient,
        location: attendance.Bed ? { ward: attendance.Bed.Ward?.wardName, bed: attendance.Bed.bedNumber } : undefined,
        hasVitalsToday, lastVitals: lastVitals ? { bloodPressure: lastVitals.bloodPressure, temperature: lastVitals.temperature, pulse: lastVitals.pulse, respiration: lastVitals.respiration, spo2: lastVitals.spo2, recordedAt: lastVitals.recordedAt } : null,
        waitTime, priority, status: hasVitalsToday ? 'completed' : (attendance.vitalsStartedAt ? 'in_progress' : 'pending'), encounterCategory: attendance.encounterCategory
      };
    });
    return {
      view,
      total: processedItems.length,
      pending: processedItems.filter((i: any) => i.status === 'pending').length,
      inProgress: processedItems.filter((i: any) => i.status === 'in_progress').length,
      completed: processedItems.filter((i: any) => i.status === 'completed').length,
      buckets: view === 'completed' ? { today: 0, inpatients: 0, overdue: 0, closed: processedItems.length } : view === 'pending' ? { today: processedItems.length, inpatients: 0, overdue: 0, closed: 0 } : { today: 0, inpatients: 0, overdue: 0, closed: 0 },
      data: processedItems,
    };
  }

  async getMedicalWorklist(query: WorklistQuery = {}): Promise<any> {
    const today = new Date(); today.setUTCHours(0, 0, 0, 0);
    const view = query.view || 'pending';
    const dateRange: any = {};
    if (query.dateFrom) dateRange.gte = query.dateFrom;
    if (query.dateTo) dateRange.lte = query.dateTo;
    if (!Object.keys(dateRange).length && view === 'completed') dateRange.gte = today;

    // The presenting complaint belongs to attendance registration, not the doctor's
    // consultation. A consultation only moves out of Pending once a diagnosis record exists.
    // Finalisation remains the sole completion event; unfinished consultations stay visible
    // even if the attendance itself is closed.
    const hasDoctorDiagnosis = { AttendanceDiagnosis: { some: {} } };
    const baseWhere: any = {
      encounterCategory: { in: ['opd', 'ipd', 'daycase'] },
      attendanceType: { not: 'walk_in' },
    };
    if (view === 'completed') {
      // A consultation is complete either when it is clinically finalised OR when its
      // attendance has been closed through discharge, referral, abscondment, death, etc.
      // Closed encounters must never remain in the In Progress queue merely because
      // Finalize & Sign was not the action that closed them.
      const completedRange = Object.keys(dateRange).length
        ? dateRange
        : { gte: daysAgo(WORKLIST_DONE_HOURS / 24) };
      baseWhere.OR = [
        { finalizedAt: completedRange },
        { status: { in: CLOSED_ATTENDANCE_STATUSES }, updatedAt: completedRange },
      ];
    } else if (view === 'in_progress') {
      // Only an open attendance can have an active medical consultation.
      baseWhere.status = { in: ['pending', 'admitted'] };
      baseWhere.finalizedAt = null;
      baseWhere.AND = [hasDoctorDiagnosis];
      if (Object.keys(dateRange).length) baseWhere.updatedAt = dateRange;
    } else {
      baseWhere.status = { in: ['pending', 'admitted'] };
      baseWhere.finalizedAt = null;
      baseWhere.NOT = hasDoctorDiagnosis;
      if (Object.keys(dateRange).length) baseWhere.dateTime = dateRange;
    }

    const activeAttendances = await this.findQueueAttendances(
      baseWhere,
      {
        Patient: { select: { id: true, surname: true, otherNames: true, dateOfBirth: true, gender: true, folderNumber: true, imageUrl: true } },
        CounterClient: { select: { name: true, ageYears: true } },
        Bed: { include: { Ward: true } },
        Vitals: { where: { recordedAt: { gte: today } }, orderBy: { recordedAt: 'desc' }, take: 1 },
        AttendanceDiagnosis: { take: 1 },
      },
    );
    activeAttendances.sort((a: any, b: any) => compareAttendanceQueueRows(a, b));

    const processedItems = activeAttendances.map((attendance: any) => {
      const identity = this.displayIdentity(attendance);
      const hasMedicalNotesToday = Boolean(
        attendance.medicalNotes || attendance.assessment || attendance.treatmentPlan ||
        attendance.historyPresentingComplaint || attendance.physicalExamination
      );
      const hasDiagnosis = (attendance.AttendanceDiagnosis?.length || 0) > 0;
      const isFinalized = Boolean(attendance.finalizedAt) || CLOSED_ATTENDANCE_STATUSES.includes(attendance.status);
      const waitTime = !hasDiagnosis && !isFinalized
        ? Math.floor((Date.now() - new Date(attendance.dateTime).getTime()) / 60000)
        : 0;
      let priority: 'routine' | 'urgent' | 'stat' = 'routine';
      const waitHours = waitTime / 60;
      if (waitHours > 48) priority = 'stat'; else if (waitHours > 24) priority = 'urgent';

      return {
        id: attendance.id, patientId: identity.patientId, attendanceId: attendance.id,
        attendanceNumber: identity.attendanceNumber,
        attendanceDateTime: identity.attendanceDateTime,
        queueRank: attendanceQueueRank(attendance),
        attendanceStatus: identity.attendanceStatus,
        patient: identity.patient,
        location: attendance.Bed ? { ward: attendance.Bed.Ward?.wardName, bed: attendance.Bed.bedNumber } : undefined,
        hasMedicalNotesToday, vitals: attendance.Vitals?.[0], hasDiagnosis, waitTime, priority,
        finalizedAt: attendance.finalizedAt,
        status: isFinalized ? 'completed' : (hasDiagnosis ? 'in_progress' : 'pending_doctor'),
        encounterCategory: attendance.encounterCategory,
      };
    });
    return {
      view,
      total: processedItems.length,
      pending: processedItems.filter((i: any) => i.status === 'pending_doctor' || i.status === 'pending_vitals_first').length,
      inProgress: processedItems.filter((i: any) => i.status === 'in_progress').length,
      completed: processedItems.filter((i: any) => i.status === 'completed').length,
      reviewed: processedItems.filter((i: any) => i.status === 'completed').length,
      buckets: view === 'completed' ? { today: 0, inpatients: 0, overdue: 0, closed: processedItems.length } : bucketsOf(processedItems),
      data: processedItems,
    };
  }

  async getLabWorklist(query: WorklistQuery = {}): Promise<any> {
    const view = query.view ?? 'pending';
    const itemDateFilter = this.workItemDateWhere(query, view === 'completed' ? 'updatedAt' : 'requestedAt');
    // To do: an unanswered request on a visit still open — the patient is here. Awaiting
    // results: the same request on a visit already closed, which would otherwise vanish when the
    // visit closes. Completed: tests answered in the last 72 hours.
    const statusForView = view === 'completed' ? 'completed' : view === 'in_progress' ? 'in_progress' : 'requested';
    const where: any = {
      status: statusForView,
      ...(view === 'completed'
        ? { updatedAt: { gte: hoursAgo(WORKLIST_DONE_HOURS) } }
        : { requestedAt: { gte: daysAgo(WORKLIST_OPEN_DAYS) } }),
      ...itemDateFilter,
    };
    const allLabTests = await this.prisma.labTest.findMany({
      where,
      select: {
        id: true,
        attendanceId: true,
        status: true,
        requestedAt: true,
        updatedAt: true,
        completedAt: true,
        Attendance: {
          select: {
            patientId: true,
            attendanceNumber: true,
            dateTime: true,
            status: true,
            Patient: { select: { surname: true, otherNames: true, dateOfBirth: true, gender: true, folderNumber: true, imageUrl: true } },
            CounterClient: { select: { name: true, ageYears: true } },
            Bed: { select: { bedNumber: true, Ward: { select: { wardName: true } } } }
          }
        },
        LabTestTemplate: { select: { name: true } }
      },
      orderBy: { requestedAt: 'desc' }
    });
    const groupedByAttendance = new Map();
    for (const test of allLabTests) {
      const attendanceId = test.attendanceId;
      if (!groupedByAttendance.has(attendanceId)) {
        groupedByAttendance.set(attendanceId, { attendanceId, ...this.displayIdentity(test.Attendance), location: test.Attendance.Bed ? { ward: test.Attendance.Bed.Ward?.wardName, bed: test.Attendance.Bed.bedNumber } : undefined, tests: [], requestedCount: 0, inProgressCount: 0, completedCount: 0, oldestRequestedAt: test.requestedAt, latestRequestedAt: test.requestedAt });
      }
      const group = groupedByAttendance.get(attendanceId); group.tests.push(test);
      if (test.status === 'requested') group.requestedCount++; else if (test.status === 'in_progress') group.inProgressCount++; else if (test.status === 'completed') group.completedCount++;
      if (new Date(test.requestedAt) < new Date(group.oldestRequestedAt)) group.oldestRequestedAt = test.requestedAt;
      if (new Date(test.requestedAt) > new Date(group.latestRequestedAt)) group.latestRequestedAt = test.requestedAt;
    }
    const processedItems = [];
    for (const group of groupedByAttendance.values()) {
      group.tests.sort((a: any, b: any) => queueTimeKey(b.requestedAt) - queueTimeKey(a.requestedAt));
      const hasPendingTests = group.requestedCount > 0 || group.inProgressCount > 0;
      const allCompleted = group.completedCount > 0 && group.requestedCount === 0 && group.inProgressCount === 0;
      let waitTime = 0; let priority = 'routine';
      if (hasPendingTests) { waitTime = Math.floor((Date.now() - new Date(group.oldestRequestedAt).getTime()) / 60000); const waitHours = waitTime / 60; if (waitHours > 48) priority = 'stat'; else if (waitHours > 24) priority = 'urgent'; }
      processedItems.push({ id: group.attendanceId, patientId: group.patientId, attendanceId: group.attendanceId, patient: group.patient, location: group.location, attendanceNumber: group.attendanceNumber, attendanceDateTime: group.attendanceDateTime, attendanceStatus: group.attendanceStatus, testCount: group.tests.length, requestedCount: group.requestedCount, inProgressCount: group.inProgressCount, completedCount: group.completedCount, hasPendingTests, hasResults: allCompleted, oldestRequestedAt: group.oldestRequestedAt, latestRequestedAt: group.latestRequestedAt, tests: group.tests, waitTime, priority, status: hasPendingTests ? 'pending' : (allCompleted ? 'completed' : 'partial') });
    }
    processedItems.sort((a: any, b: any) => queueTimeKey(b.latestRequestedAt) - queueTimeKey(a.latestRequestedAt));
    const buckets = {
      today: view === 'pending' ? processedItems.length : 0,
      inpatients: 0,
      overdue: 0,
      closed: view === 'completed' ? processedItems.length : 0,
    };
    return { view, total: processedItems.length, pending: processedItems.filter((i: any) => i.hasPendingTests).length, completed: processedItems.filter((i: any) => i.hasResults).length, inProgress: processedItems.filter((i: any) => i.inProgressCount > 0).length, buckets, data: processedItems };
  }

  async getPharmacyWorklist(query: WorklistQuery = {}): Promise<any> {
    const view = query.view ?? 'pending';
    const itemDateFilter = this.workItemDateWhere(query, view === 'completed' ? 'dispensedAt' : view === 'in_progress' ? 'dispensingStartedAt' : 'prescribedAt');
    // Prescriptions on open visits are counter work; the same prescription on a closed visit is
    // an outstanding collection the patient left without. Dispensed rows are the completed view.
    const where: any = view === 'completed'
      ? { status: 'dispensed', dispensedAt: { gte: hoursAgo(WORKLIST_DONE_HOURS) }, ...itemDateFilter }
      : view === 'in_progress'
        ? { status: 'prescribed', dispensingStartedAt: { not: null }, ...itemDateFilter }
        : { status: 'prescribed', dispensingStartedAt: null, prescribedAt: { gte: daysAgo(WORKLIST_OPEN_DAYS) }, ...itemDateFilter };
    const allMedications = await this.prisma.medication.findMany({
      where,
      select: {
        id: true,
        attendanceId: true,
        name: true,
        dosage: true,
        frequency: true,
        duration: true,
        status: true,
        prescribedAt: true,
        dispensingStartedAt: true,
        dispensingStartedById: true,
        dispensedAt: true,
        StockItem: { select: { name: true } },
        Attendance: {
          select: {
            patientId: true,
            attendanceNumber: true,
            dateTime: true,
            status: true,
            Patient: { select: { id: true, surname: true, otherNames: true, dateOfBirth: true, gender: true, folderNumber: true, imageUrl: true } },
            CounterClient: { select: { name: true, ageYears: true } },
            Bed: { select: { bedNumber: true, Ward: { select: { wardName: true } } } }
          }
        }
      },
      orderBy: { prescribedAt: 'desc' }
    });
    const groupedByAttendance = new Map<string, any>();
    for (const med of allMedications) {
      const attendanceId = med.attendanceId;
      if (!groupedByAttendance.has(attendanceId)) {
        groupedByAttendance.set(attendanceId, { attendanceId: med.attendanceId, ...this.displayIdentity(med.Attendance), location: med.Attendance.Bed ? { ward: med.Attendance.Bed.Ward?.wardName, bed: med.Attendance.Bed.bedNumber } : undefined, medications: [], prescribedCount: 0, inProgressCount: 0, dispensedCount: 0, oldestPrescribedAt: med.prescribedAt, newestPrescribedAt: med.prescribedAt });
      }
      const group = groupedByAttendance.get(attendanceId)!; group.medications.push(med);
      if (med.status === 'prescribed' && med.dispensingStartedAt) group.inProgressCount++; else if (med.status === 'prescribed') group.prescribedCount++; else if (med.status === 'dispensed') group.dispensedCount++;
      if (new Date(med.prescribedAt) < new Date(group.oldestPrescribedAt)) group.oldestPrescribedAt = med.prescribedAt;
      if (new Date(med.prescribedAt) > new Date(group.newestPrescribedAt)) group.newestPrescribedAt = med.prescribedAt;
    }
    const processedItems: any[] = [];
    for (const group of groupedByAttendance.values()) {
      group.medications.sort((a: any, b: any) => queueTimeKey(b.prescribedAt) - queueTimeKey(a.prescribedAt));
      const hasPendingPrescriptions = group.prescribedCount > 0;
      const hasInProgressPrescriptions = group.inProgressCount > 0;
      const allDispensed = group.prescribedCount === 0 && group.inProgressCount === 0 && group.dispensedCount > 0;
      let waitTime = 0; let priority: 'routine' | 'urgent' | 'stat' = 'routine';
      if (hasPendingPrescriptions || hasInProgressPrescriptions) { const waitAnchor = hasPendingPrescriptions ? group.oldestPrescribedAt : group.medications.map((med: any) => med.dispensingStartedAt).filter(Boolean).sort((a: Date, b: Date) => new Date(a).getTime() - new Date(b).getTime())[0] || group.oldestPrescribedAt; waitTime = Math.floor((Date.now() - new Date(waitAnchor).getTime()) / 60000); const waitHours = waitTime / 60; if (waitHours > 48) priority = 'stat'; else if (waitHours > 24) priority = 'urgent'; }
      processedItems.push({ id: group.attendanceId, patientId: group.patientId, attendanceId: group.attendanceId, patient: group.patient, location: group.location, attendanceNumber: group.attendanceNumber, attendanceDateTime: group.attendanceDateTime, attendanceStatus: group.attendanceStatus, prescriptionCount: group.prescribedCount + group.inProgressCount + group.dispensedCount, prescribedCount: group.prescribedCount, inProgressCount: group.inProgressCount, dispensedCount: group.dispensedCount, hasPendingPrescriptions, hasBeenDispensed: allDispensed, oldestPrescribedAt: group.oldestPrescribedAt, newestPrescribedAt: group.newestPrescribedAt, medications: group.medications.map((m: any) => ({ id: m.id, name: m.StockItem?.name || m.name, dosage: m.dosage, frequency: m.frequency, duration: m.duration, status: m.status, prescribedAt: m.prescribedAt, dispensingStartedAt: m.dispensingStartedAt, dispensedAt: m.dispensedAt })), waitTime, priority, status: hasPendingPrescriptions ? 'pending' : (hasInProgressPrescriptions ? 'in_progress' : (allDispensed ? 'dispensed' : 'partial')), encounterCategory: 'ipd' });
    }
    processedItems.sort((a: any, b: any) => queueTimeKey(b.newestPrescribedAt) - queueTimeKey(a.newestPrescribedAt));
    const buckets = {
      today: view === 'pending' ? processedItems.length : 0,
      inpatients: 0,
      overdue: 0,
      closed: view === 'completed' ? processedItems.length : 0,
    };
    return { view, total: processedItems.length, pending: processedItems.filter((i: any) => i.hasPendingPrescriptions).length, inProgress: processedItems.filter((i: any) => i.inProgressCount > 0).length, dispensed: processedItems.filter((i: any) => i.hasBeenDispensed).length, buckets, data: processedItems };
  }

  async getRadiologyWorklist(query: WorklistQuery = {}): Promise<any> {
    const view = query.view ?? 'pending';
    const itemDateFilter = this.workItemDateWhere(query, view === 'completed' ? 'updatedAt' : 'requestedAt');
    // To do: a scan requested on a visit still open. Awaiting results: the same request on a
    // visit already closed. Completed: scans reported in the last 72 hours.
    const statusForView = view === 'completed' ? 'completed' : view === 'in_progress' ? 'in_progress' : 'requested';
    const where: any = {
      status: statusForView,
      ...(view === 'completed'
        ? { updatedAt: { gte: hoursAgo(WORKLIST_DONE_HOURS) } }
        : { requestedAt: { gte: daysAgo(WORKLIST_OPEN_DAYS) } }),
      ...itemDateFilter,
    };
    const allScans = await this.prisma.scan.findMany({
      where,
      include: { Attendance: { include: { Patient: { select: { id: true, surname: true, otherNames: true, dateOfBirth: true, gender: true, folderNumber: true, imageUrl: true } }, CounterClient: { select: { name: true, ageYears: true } }, Bed: { include: { Ward: true } } } }, ScanTemplate: true, User_Scan_performedByIdToUser: { select: { fullName: true } } }, orderBy: { requestedAt: 'desc' }
    });
    const groupedByAttendance = new Map<string, any>();
    for (const scan of allScans) {
      const attendanceId = scan.attendanceId;
      if (!groupedByAttendance.has(attendanceId)) {
        groupedByAttendance.set(attendanceId, { attendanceId: scan.attendanceId, ...this.displayIdentity(scan.Attendance), location: scan.Attendance.Bed ? { ward: scan.Attendance.Bed.Ward?.wardName, bed: scan.Attendance.Bed.bedNumber } : undefined, scans: [], requestedCount: 0, inProgressCount: 0, completedCount: 0, oldestRequestedAt: scan.requestedAt, latestRequestedAt: scan.requestedAt, highestPriority: 'routine' });
      }
      const group = groupedByAttendance.get(attendanceId)!; group.scans.push(scan);
      if (scan.status === 'requested') group.requestedCount++; else if (scan.status === 'in_progress') group.inProgressCount++; else if (scan.status === 'completed') group.completedCount++;
      if (new Date(scan.requestedAt) < new Date(group.oldestRequestedAt)) group.oldestRequestedAt = scan.requestedAt;
      if (new Date(scan.requestedAt) > new Date(group.latestRequestedAt)) group.latestRequestedAt = scan.requestedAt;
      let priorityWeight = (scan.priority as string) === 'stat' ? 3 : scan.priority === 'urgent' ? 2 : 1;
      let currentWeight = (group.highestPriority as string) === 'stat' ? 3 : group.highestPriority === 'urgent' ? 2 : 1;
      if (priorityWeight > currentWeight) group.highestPriority = scan.priority || 'routine';
    }
    const processedItems: any[] = [];
    for (const group of groupedByAttendance.values()) {
      group.scans.sort((a: any, b: any) => queueTimeKey(b.requestedAt) - queueTimeKey(a.requestedAt));
      const hasPendingScans = group.requestedCount > 0 || group.inProgressCount > 0;
      const allCompleted = group.completedCount > 0 && group.requestedCount === 0 && group.inProgressCount === 0;
      let waitTime = 0; let priority: 'routine' | 'urgent' | 'stat' = group.highestPriority as any;
      if (hasPendingScans) { waitTime = Math.floor((Date.now() - new Date(group.oldestRequestedAt).getTime()) / 60000); const waitHours = waitTime / 60; if (priority !== 'stat' && waitHours > 48) priority = 'stat'; else if (priority !== 'stat' && waitHours > 24 && priority !== 'urgent') priority = 'urgent'; }
      processedItems.push({
        id: group.attendanceId, patientId: group.patientId, attendanceId: group.attendanceId, patient: group.patient,
        location: group.location, attendanceNumber: group.attendanceNumber, attendanceDateTime: group.attendanceDateTime,
        attendanceStatus: group.attendanceStatus, scanCount: group.scans.length, requestedCount: group.requestedCount,
        inProgressCount: group.inProgressCount, completedCount: group.completedCount, hasPendingScans, hasResults: allCompleted,
        oldestRequestedAt: group.oldestRequestedAt,
        latestRequestedAt: group.latestRequestedAt,
        scanTypes: group.scans.map((s: any) => s.ScanTemplate?.name || s.scanType || 'Unknown').join(', '),
        scans: group.scans.map((s: any) => ({
          id: s.id, status: s.status, priority: s.priority, scanType: s.scanType,
          templateName: s.ScanTemplate?.name || s.scanType, bodyPart: s.bodyPart ?? null,
          requestedAt: s.requestedAt, completedAt: s.completedAt ?? null,
          performedBy: s.User_Scan_performedByIdToUser?.fullName ?? null,
        })),
        waitTime, priority, status: hasPendingScans ? 'pending' : (allCompleted ? 'completed' : 'partial'), encounterCategory: 'ipd',
      });
    }
    processedItems.sort((a: any, b: any) => queueTimeKey(b.latestRequestedAt) - queueTimeKey(a.latestRequestedAt));
    const buckets = {
      today: view === 'pending' ? processedItems.length : 0,
      inpatients: 0,
      overdue: 0,
      closed: view === 'pending' ? 0 : processedItems.length,
    };
    return { view, total: processedItems.length, pending: processedItems.filter((i: any) => i.hasPendingScans).length, completed: processedItems.filter((i: any) => i.hasResults).length, inProgress: processedItems.filter((i: any) => i.inProgressCount > 0).length, buckets, data: processedItems };
  }

  async getProceduresWorklist(query: WorklistQuery = {}): Promise<any> {
    const view = query.view ?? 'pending';
    const itemDateFilter = this.workItemDateWhere(query, view === 'completed' ? 'updatedAt' : 'createdAt');
    // Theatre work on an open visit; a procedure still scheduled on a closed visit is the
    // outcome that slipped through and needs chasing. Completed rows are the last 72 hours.
    const statusForView = view === 'completed' ? 'completed' : view === 'in_progress' ? 'in_progress' : 'scheduled';
    const where: any = {
      status: statusForView,
      ...(view === 'completed'
        ? { updatedAt: { gte: hoursAgo(WORKLIST_DONE_HOURS) } }
        : { createdAt: { gte: daysAgo(WORKLIST_OPEN_DAYS) } }),
      ...itemDateFilter,
    };
    const allProcedures = await this.prisma.procedure.findMany({
      where,
      include: { Attendance: { include: { Patient: { select: { id: true, surname: true, otherNames: true, dateOfBirth: true, gender: true, folderNumber: true, imageUrl: true } }, CounterClient: { select: { name: true, ageYears: true } }, Bed: { include: { Ward: true } } } }, ProcedureTemplate: true, User_Procedure_performedByIdToUser: { select: { fullName: true } } }, orderBy: { createdAt: 'desc' }
    });
    // ZOOM02A is an inpatient detention tariff, not an operative/minor procedure.
    const theatreProcedures = allProcedures.filter((procedure: any) =>
      !['PROC-ZOOM02A', 'ZOOM02A'].includes(String(procedure.ProcedureTemplate?.procedureCode || '').toUpperCase())
    );
    const groupedByAttendance = new Map<string, any>();
    for (const procedure of theatreProcedures) {
      const attendanceId = procedure.attendanceId;
      if (!groupedByAttendance.has(attendanceId)) {
        groupedByAttendance.set(attendanceId, { attendanceId: procedure.attendanceId, ...this.displayIdentity(procedure.Attendance), location: procedure.Attendance.Bed ? { ward: procedure.Attendance.Bed.Ward?.wardName, bed: procedure.Attendance.Bed.bedNumber } : undefined, procedures: [], latestCreatedAt: procedure.createdAt, scheduledCount: 0, inProgressCount: 0, completedCount: 0, earliestScheduledDate: null });
      }
      const group = groupedByAttendance.get(attendanceId)!; group.procedures.push(procedure);
      if (queueTimeKey(procedure.createdAt) > queueTimeKey(group.latestCreatedAt)) group.latestCreatedAt = procedure.createdAt;
      if (procedure.status === 'scheduled') group.scheduledCount++; else if (procedure.status === 'in_progress') group.inProgressCount++; else if (procedure.status === 'completed') group.completedCount++;
      if (procedure.scheduledDate && (!group.earliestScheduledDate || new Date(procedure.scheduledDate) < new Date(group.earliestScheduledDate))) group.earliestScheduledDate = procedure.scheduledDate;
    }
    const processedItems: any[] = [];
    for (const group of groupedByAttendance.values()) {
      group.procedures.sort((a: any, b: any) => queueTimeKey(b.createdAt) - queueTimeKey(a.createdAt));
      const hasPendingProcedures = group.scheduledCount > 0 || group.inProgressCount > 0;
      const hasBeenPerformed = group.completedCount > 0 && group.scheduledCount === 0 && group.inProgressCount === 0;
      let waitTime = 0; let priority: 'routine' | 'urgent' | 'stat' = 'routine';
      if (hasPendingProcedures && group.earliestScheduledDate) {
        const minutesUntilScheduled = Math.floor((new Date(group.earliestScheduledDate).getTime() - Date.now()) / 60000);
        waitTime = Math.max(0, minutesUntilScheduled);
        if (minutesUntilScheduled < 0) { const overdueHours = Math.abs(minutesUntilScheduled) / 60; if (overdueHours > 24) priority = 'stat'; else if (overdueHours > 12) priority = 'urgent'; }
        else { const waitHours = minutesUntilScheduled / 60; if (waitHours < 1) priority = 'stat'; else if (waitHours < 6) priority = 'urgent'; }
      }
      processedItems.push({ id: group.attendanceId, patientId: group.patientId, attendanceId: group.attendanceId, patient: group.patient, location: group.location, attendanceNumber: group.attendanceNumber, attendanceDateTime: group.attendanceDateTime, attendanceStatus: group.attendanceStatus, procedureCount: group.procedures.length, scheduledCount: group.scheduledCount, inProgressCount: group.inProgressCount, completedCount: group.completedCount, hasPendingProcedures, hasBeenPerformed, earliestScheduledDate: group.earliestScheduledDate, latestCreatedAt: group.latestCreatedAt, procedureNames: group.procedures.map((p: any) => p.ProcedureTemplate?.name || 'Unknown').join(', '), procedureIds: group.procedures.filter((p: any) => ['in_progress', 'scheduled'].includes(p.status)).sort((a: any, b: any) => (a.status === 'in_progress' ? 0 : 1) - (b.status === 'in_progress' ? 0 : 1)).map((p: any) => p.id), waitTime, priority, status: hasBeenPerformed ? 'completed' : (group.inProgressCount > 0 ? 'in_progress' : 'scheduled'), encounterCategory: 'ipd' });
    }
    processedItems.sort((a: any, b: any) => queueTimeKey(b.latestCreatedAt) - queueTimeKey(a.latestCreatedAt));
    const buckets = {
      today: view === 'pending' ? processedItems.length : 0,
      inpatients: 0,
      overdue: 0,
      closed: view === 'pending' ? 0 : processedItems.length,
    };
    return { view, total: processedItems.length, scheduled: processedItems.filter((i: any) => i.status === 'scheduled').length, inProgress: processedItems.filter((i: any) => i.status === 'in_progress').length, completed: processedItems.filter((i: any) => i.status === 'completed').length, buckets, data: processedItems };
  }

  async startMaternalTask(attendanceId: string, userId: string) {
    const actorId = await this.requireActorId(userId);
    return this.prisma.$transaction(async (tx) => {
      const attendance = await tx.attendance.findUnique({
        where: { id: attendanceId },
        select: { id: true, status: true, attendanceType: true, maternalStartedAt: true },
      });
      if (!attendance) throw new NotFoundError('Encounter', attendanceId);
      if (!['antenatal', 'delivery', 'postnatal'].includes(attendance.attendanceType)) {
        throw new ValidationError('This attendance is not a maternal visit');
      }
      if (attendance.status === 'cancelled') throw new ConflictError('A maternal task cannot be started for a cancelled attendance');

      const existingRecord = attendance.attendanceType === 'antenatal'
        ? await tx.aNCVisit.findFirst({ where: { attendanceId }, select: { id: true } })
        : attendance.attendanceType === 'delivery'
          ? await tx.deliveryRecord.findFirst({ where: { attendanceId }, select: { id: true } })
          : await tx.postnatalRecord.findFirst({ where: { attendanceId }, select: { id: true } });
      if (existingRecord) return attendance;
      if (attendance.maternalStartedAt) return attendance;

      const startedAt = new Date();
      const claimed = await tx.attendance.updateMany({
        where: { id: attendanceId, status: { not: 'cancelled' }, maternalStartedAt: null },
        data: { maternalStartedAt: startedAt, maternalStartedById: actorId },
      });
      if (claimed.count !== 1) {
        const latest = await tx.attendance.findUnique({ where: { id: attendanceId }, select: { id: true, status: true, attendanceType: true, maternalStartedAt: true } });
        if (latest?.maternalStartedAt) return latest;
        throw new ConflictError('The maternal task changed in another session; refresh the waiting list');
      }

      const updated = await tx.attendance.findUnique({
        where: { id: attendanceId },
        select: { id: true, status: true, attendanceType: true, maternalStartedAt: true },
      });
      if (!updated) throw new NotFoundError('Encounter', attendanceId);
      await appendClinicalRecordAudit(tx, actorId, 'Attendance', attendanceId, 'update',
        { maternalStartedAt: null },
        { maternalStartedAt: startedAt, maternalStartedById: actorId },
        { workflow: 'maternal_task_started', visitType: attendance.attendanceType });
      return updated;
    });
  }

  async getMaternalWorklist(query: WorklistQuery = {}): Promise<any> {
    const view = query.view || 'pending';
    const range: any = {};
    if (query.dateFrom) range.gte = query.dateFrom;
    if (query.dateTo) range.lte = query.dateTo;
    if (view === 'completed' && !Object.keys(range).length) range.gte = startOfCurrentDay();

    // Each maternal attendance has one task-start event and one matching clinical record.
    // Unfinished work remains visible after attendance closure; cancelled visits are excluded.
    const maternalTypes = ['antenatal', 'delivery', 'postnatal'];
    const where: any = { attendanceType: { in: maternalTypes }, status: { not: 'cancelled' } };
    const taskRelations: Record<string, any> = {
      antenatal: { antenatalVisits: { some: Object.keys(range).length ? { visitDate: range } : {} } },
      delivery: { deliveryRecords: { some: Object.keys(range).length ? { deliveryDate: range } : {} } },
      postnatal: { postnatalRecords: { some: Object.keys(range).length ? { examinationDate: range } : {} } },
    };
    const pendingRelations: Record<string, any> = {
      antenatal: { antenatalVisits: { none: {} }, maternalStartedAt: null },
      delivery: { deliveryRecords: { none: {} }, maternalStartedAt: null },
      postnatal: { postnatalRecords: { none: {} }, maternalStartedAt: null },
    };
    const inProgressRelations: Record<string, any> = {
      antenatal: { antenatalVisits: { none: {} }, maternalStartedAt: { not: null } },
      delivery: { deliveryRecords: { none: {} }, maternalStartedAt: { not: null } },
      postnatal: { postnatalRecords: { none: {} }, maternalStartedAt: { not: null } },
    };
    if (view === 'in_progress') {
      where.OR = maternalTypes.map(type => ({ attendanceType: type, ...inProgressRelations[type] }));
      if (Object.keys(range).length) where.maternalStartedAt = range;
    } else if (view === 'completed') {
      where.OR = maternalTypes.map(type => ({ attendanceType: type, ...taskRelations[type] }));
    } else {
      where.OR = maternalTypes.map(type => ({ attendanceType: type, ...pendingRelations[type] }));
      if (Object.keys(range).length) where.dateTime = range;
    }

    const maternalAttendances = await this.findQueueAttendances(
      where,
      {
        Patient: { select: { id: true, surname: true, otherNames: true, dateOfBirth: true, gender: true, folderNumber: true, imageUrl: true } },
        CounterClient: { select: { name: true, ageYears: true } },
        Bed: { include: { Ward: true } },
        Vitals: { orderBy: { recordedAt: 'desc' }, take: 1 },
        antenatalBookings: true,
        currentAntenatalBookings: true,
        antenatalVisits: { where: Object.keys(range).length ? { visitDate: range } : {}, orderBy: { visitDate: 'desc' }, take: 1 },
        deliveryRecords: { where: Object.keys(range).length ? { deliveryDate: range } : {}, orderBy: { deliveryDate: 'desc' }, take: 1 },
        postnatalRecords: { where: Object.keys(range).length ? { examinationDate: range } : {}, orderBy: { examinationDate: 'desc' }, take: 1 },
      },
    );
    maternalAttendances.sort((a: any, b: any) => compareAttendanceQueueRows(a, b));
    const processedItems = maternalAttendances.map((attendance: any) => {
      const identity = this.displayIdentity(attendance);
      const antenatal = attendance.antenatalBookings[0] || attendance.currentAntenatalBookings[0];
      const delivery = attendance.deliveryRecords[0];
      const postnatal = attendance.postnatalRecords[0];
      const lastVitals = attendance.Vitals?.[0];
      const completed = Boolean(attendance.antenatalVisits?.length || attendance.deliveryRecords?.length || attendance.postnatalRecords?.length);
      const inProgress = !completed && Boolean(attendance.maternalStartedAt);
      const waitAnchor = inProgress ? attendance.maternalStartedAt : attendance.dateTime;
      const waitTime = completed ? 0 : Math.floor((Date.now() - new Date(waitAnchor).getTime()) / 60000);
      let priority: 'routine' | 'urgent' | 'stat' = 'routine';
      const riskLevel = antenatal?.riskLevel || 'low';
      if (!completed) { const waitHours = waitTime / 60; if (riskLevel === 'high' || waitHours > 48) priority = 'stat'; else if (riskLevel === 'medium' || waitHours > 24) priority = 'urgent'; }
      return {
        id: attendance.id, patientId: identity.patientId, attendanceId: attendance.id,
        attendanceNumber: identity.attendanceNumber, attendanceDateTime: identity.attendanceDateTime,
        queueRank: attendanceQueueRank(attendance), patient: identity.patient,
        location: attendance.Bed ? { ward: attendance.Bed.Ward?.wardName, bed: attendance.Bed.bedNumber } : undefined,
        visitType: attendance.attendanceType as any, attendanceStatus: identity.attendanceStatus,
        maternalStartedAt: attendance.maternalStartedAt ?? null,
        status: completed ? 'completed' : (inProgress ? 'in_progress' : 'pending'), hasBeenAttended: completed,
        completedAt: attendance.antenatalVisits?.[0]?.visitDate || delivery?.deliveryDate || postnatal?.examinationDate,
        waitTime, priority, riskLevel, encounterCategory: attendance.encounterCategory,
        gestationalAge: antenatal?.gestationalAgeWeeks, edd: antenatal?.edd,
        deliveryDate: delivery?.deliveryDate, deliveryType: delivery?.deliveryType,
        postnatalDay: postnatal?.dayNumber, complaints: attendance.medicalNotes,
        latestVitals: lastVitals ? { bloodPressure: lastVitals.bloodPressure, temperature: lastVitals.temperature, pulse: lastVitals.pulse } : undefined,
      };
    });
    return {
      view, total: processedItems.length,
      pending: processedItems.filter((i: any) => i.status === 'pending').length,
      inProgress: processedItems.filter((i: any) => i.status === 'in_progress').length,
      completed: processedItems.filter((i: any) => i.status === 'completed').length,
      buckets: view === 'completed' ? { today: 0, inpatients: 0, overdue: 0, closed: processedItems.length } : view === 'pending' ? { today: processedItems.length, inpatients: 0, overdue: 0, closed: 0 } : { today: 0, inpatients: 0, overdue: 0, closed: 0 }, data: processedItems,
    };
  }

  /**
   * Legacy follow-up list for investigations left unanswered after the attendance was closed.
   * This is intentionally separate from the three task-status tabs: it is a closed-visit
   * follow-up view, not an "in progress" task state.
   */
  async getOutstandingResultsWorklist(query: WorklistQuery = {}): Promise<any> {
    const closedAtRange: any = {};
    if (query.dateFrom) closedAtRange.gte = query.dateFrom;
    if (query.dateTo) closedAtRange.lte = query.dateTo;
    if (!Object.keys(closedAtRange).length) closedAtRange.gte = daysAgo(WORKLIST_OPEN_DAYS);
    const rows = await this.findQueueAttendances(
      {
        status: { in: CLOSED_ATTENDANCE_STATUSES },
        updatedAt: closedAtRange,
        encounterCategory: { in: ['opd', 'ipd', 'daycase'] },
        ...(query.attendanceTypes?.length ? { attendanceType: { in: query.attendanceTypes } } : {}),
        OR: [
          { LabTest: { some: { status: { in: [...UNANSWERED_INVESTIGATION.labTest] } } } },
          { Scan: { some: { status: { in: [...UNANSWERED_INVESTIGATION.scan] } } } },
          { Procedure: { some: { status: { in: [...UNANSWERED_INVESTIGATION.procedure] } } } },
        ],
      },
      {
        Patient: { select: { id: true, surname: true, otherNames: true, dateOfBirth: true, gender: true, folderNumber: true, imageUrl: true } },
        CounterClient: { select: { name: true, ageYears: true } },
        Bed: { include: { Ward: true } },
        LabTest: { where: { status: { in: [...UNANSWERED_INVESTIGATION.labTest] } }, select: { id: true, status: true, requestedAt: true, LabTestTemplate: { select: { name: true } } } },
        Scan: { where: { status: { in: [...UNANSWERED_INVESTIGATION.scan] } }, select: { id: true, status: true, requestedAt: true, ScanTemplate: { select: { name: true } } } },
        Procedure: { where: { status: { in: [...UNANSWERED_INVESTIGATION.procedure] } }, select: { id: true, status: true, scheduledDate: true, ProcedureTemplate: { select: { name: true } } } },
      },
    );

    const processedItems = rows
      .filter((attendance: any) => (attendance.LabTest?.length || 0) + (attendance.Scan?.length || 0) + (attendance.Procedure?.length || 0) > 0)
      .map((attendance: any) => {
        const identity = this.displayIdentity(attendance);
        const items = [
          ...(attendance.LabTest || []).map((t: any) => ({ kind: 'lab', id: t.id, name: t.LabTestTemplate?.name || 'Lab test', requestedAt: t.requestedAt ?? null, status: t.status })),
          ...(attendance.Scan || []).map((s: any) => ({ kind: 'scan', id: s.id, name: s.ScanTemplate?.name || 'Scan', requestedAt: s.requestedAt ?? null, status: s.status })),
          ...(attendance.Procedure || []).map((p: any) => ({ kind: 'procedure', id: p.id, name: p.ProcedureTemplate?.name || 'Procedure', requestedAt: p.scheduledDate ?? null, status: p.status })),
        ];
        return {
          id: attendance.id,
          patientId: identity.patientId,
          attendanceId: attendance.id,
          attendanceNumber: attendance.attendanceNumber,
          attendanceDateTime: attendance.dateTime,
          attendanceStatus: attendance.status,
          closedAt: attendance.updatedAt,
          visitType: attendance.attendanceType,
          patient: identity.patient,
          location: attendance.Bed ? { ward: attendance.Bed.Ward?.wardName, bed: attendance.Bed.bedNumber } : undefined,
          outstanding: items,
          outstandingCount: items.length,
          labCount: (attendance.LabTest || []).length,
          scanCount: (attendance.Scan || []).length,
          procedureCount: (attendance.Procedure || []).length,
          priority: 'urgent' as const,
          waitTime: Math.floor((Date.now() - new Date(attendance.updatedAt).getTime()) / 60000),
          status: 'outstanding_results',
          encounterCategory: attendance.encounterCategory,
        };
      })
      // The visit left the queue days ago; longest-closed is the most overdue follow-up.
      .sort((a: any, b: any) => queueTimeKey(a.closedAt) - queueTimeKey(b.closedAt));

    return {
      view: 'outstanding',
      total: processedItems.length,
      pending: processedItems.length,
      recent: 0,
      buckets: { today: 0, inpatients: 0, overdue: 0, closed: processedItems.length },
      data: processedItems,
    };
  }

  // ============================================
  // HELPERS
  // ============================================
  private calculateAge(dateOfBirth: Date): number {
    const birthDate = new Date(dateOfBirth); const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) age--;
    return age;
  }
}