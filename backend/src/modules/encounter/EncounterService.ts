import { PrismaClient, AttendanceStatus } from '@prisma/client';
import { BaseService } from '../../shared/base/BaseService';
import { EncounterRepository, resolvePatientClassification, validateClinicalDocumentation } from './EncounterRepository';
import { getCounterService } from '../../services/CounterService';
import { cached } from '../../utils/ttlCache';
import { ValidationError, NotFoundError, ConflictError } from '../../utils/errors';
import { releaseBedForAttendance } from '../bed/bedOccupancy';
import { NotificationService } from '../notification/NotificationService';

import { 
  CreateEncounterDTO, UpdateEncounterDTO, AddDiagnosisDTO, AddVitalsDTO, 
  AddPrescriptionDTO, AddLabTestDTO, AddScanDTO, AddProcedureDTO, AddServiceDTO,
  CreateAdmissionDTO, AddDailyNoteDTO, DetentionPatientFilters, ConvertDetentionToIPDDTO, WorklistQuery
} from './EncounterTypes';

/** Worklists are identical for every user. One result is shared for a few seconds; the cache is
 *  also cleared the moment anyone saves a change (see realtimeBroadcast), so a screen that
 *  refreshes after a save never receives stale data. */
const WORKLIST_CACHE_MS = 5_000;

export class EncounterService extends BaseService {
  private repository: EncounterRepository;
  private prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    super('EncounterService');
    this.prisma = prisma;
    this.repository = new EncounterRepository(prisma);
  }

  // ============================================
  // CREATE ENCOUNTER (WRAPPED IN ATOMIC TRANSACTION)
  // ============================================
  async createEncounter(data: CreateEncounterDTO, userId: string) {
    validateClinicalDocumentation(data as Record<string, any>);
    if (data.paymentMode === 'corporate' && !data.corporateAccountId) throw new ValidationError('Corporate Account ID is required');

    if (data.patientId) {
      const patient = await this.prisma.patient?.findUnique({ where: { id: data.patientId }, select: { isDeceased: true } });
      if (patient?.isDeceased) throw new ValidationError('This patient is recorded as deceased. New attendances and admissions are not permitted.');
    }

    // Keep facility-level NEW/OLD classification consistent with the repository path used by reports.
    const previousAttendance = await this.prisma.attendance.findFirst({
      where: { patientId: data.patientId, status: { not: 'cancelled' } },
      select: { id: true },
    });
    const patientClassification = resolvePatientClassification(data.patientClassification, Boolean(previousAttendance));

    let encounterCategory = data.encounterCategory || 'opd';
    let admissionType = data.admissionType;
    let shouldCreateAdmission = false;

    if (data.expectedStayHours && data.expectedStayHours <= 12) {
      encounterCategory = 'daycase';
    } else if (
      (data.isObservation && (!data.expectedStayHours || data.expectedStayHours <= 48)) ||
      (data.expectedStayHours && data.expectedStayHours > 12 && data.expectedStayHours <= 48)
    ) {
      encounterCategory = 'ipd';
      admissionType = 'detention_observation';
      shouldCreateAdmission = true;
    } else if (data.expectedStayHours && data.expectedStayHours > 48) {
      encounterCategory = 'ipd';
      admissionType = data.admissionType || 'emergency';
      shouldCreateAdmission = true;
    } else if (data.admissionType && data.admissionType !== 'detention_observation') {
      encounterCategory = 'ipd';
      admissionType = data.admissionType;
      shouldCreateAdmission = true;
    }

    if (encounterCategory !== 'opd' && (!data.bedId || !data.wardId)) {
      throw new ValidationError(`${encounterCategory.toUpperCase()} requires a bed and ward assignment`);
    }

    let insuranceProviderId = data.insuranceProviderId;
    if (data.paymentMode === 'nhis' && !insuranceProviderId) {
      const nhisProvider = await this.prisma.insuranceProvider.findFirst({ where: { type: 'nhis', isActive: true } });
      if (nhisProvider) insuranceProviderId = nhisProvider.id;
    }
    if (data.paymentMode === 'cash' || data.paymentMode === 'corporate') insuranceProviderId = undefined;

    // ✅ PRODUCTION FIX: Wrap entire complex creation flow in a transaction
    if (data.bedId && !data.wardId) throw new ValidationError('A ward is required when assigning a bed');

    let newAdmissionId: string | undefined;
    const createdEncounter = await this.prisma.$transaction(async (tx) => {
      let nhisCCC = data.nhisCCC;
      if (data.paymentMode === 'nhis') {
        // Lock the patient row so membership edits cannot race this eligibility check.
        if (typeof tx.$queryRaw === 'function') {
          await tx.$queryRaw`SELECT "id" FROM "Patient" WHERE "id" = ${data.patientId} FOR UPDATE`;
        }
        const patient = await tx.patient.findUnique({
          where: { id: data.patientId },
          select: { id: true, nhisNumber: true, hinNumber: true, nhisActive: true, nhisExpiryDate: true },
        });
        if (!patient) throw new NotFoundError('Patient', data.patientId);

        const membershipId = String(patient.nhisNumber || patient.hinNumber || '').trim();
        if (!membershipId || !patient.nhisExpiryDate) {
          throw new ValidationError('NHIS membership details are missing. Update the patient record with the membership number and expiry date before creating an NHIS attendance.');
        }

        const now = new Date();
        const patientExpiry = new Date(patient.nhisExpiryDate);
        const patientExpiryEnd = new Date(patientExpiry);
        patientExpiryEnd.setHours(23, 59, 59, 999);
        if (!patient.nhisActive || Number.isNaN(patientExpiry.getTime()) || patientExpiryEnd < now) {
          throw new ValidationError('NHIS membership is inactive or expired. Verify or update the patient membership before creating an NHIS attendance.');
        }

        // nhisActive is also set from coverage dates in registration; it is not proof
        // of verification. The latest NHIA result must match the current membership.
        const latestCheck = await tx.nHISEligibilityCheck.findFirst({
          where: { patientId: patient.id },
          orderBy: { checkTimestamp: 'desc' },
        });
        const verifiedExpiryEnd = latestCheck?.membershipExpiry
          ? new Date(latestCheck.membershipExpiry)
          : null;
        verifiedExpiryEnd?.setHours(23, 59, 59, 999);
        if (
          !latestCheck ||
          latestCheck.membershipId.trim() !== membershipId ||
          latestCheck.status !== 'active' ||
          !verifiedExpiryEnd ||
          Number.isNaN(verifiedExpiryEnd.getTime()) ||
          verifiedExpiryEnd < now ||
          latestCheck.checkTimestamp > now
        ) {
          throw new ValidationError('NHIS membership has not been verified as active with NHIA for this membership number. Verify the patient membership before creating an NHIS attendance.');
        }

        // The encounter may be created after eligibility is confirmed and before
        // the NHIA CCC is requested. Claims remain blocked until a valid CCC is saved.
        nhisCCC = String(data.nhisCCC ?? '').trim();
        if (nhisCCC && !/^\d{5}$/.test(nhisCCC)) {
          throw new ValidationError('A manually entered NHIS CCC must be exactly 5 digits');
        }
      }
      // Validate and reserve the bed inside the same transaction as encounter creation.
      // A stale bed list or two concurrent registrations must not allocate one bed twice.
      if (data.bedId) {
        const bed = await tx.bed.findUnique({
          where: { id: data.bedId },
          select: { id: true, wardId: true, isOccupied: true, Ward: { select: { id: true, isActive: true } } },
        });
        if (!bed) throw new NotFoundError('Bed', data.bedId);
        if (bed.wardId !== data.wardId) throw new ValidationError('The selected bed does not belong to the selected ward');
        if (!bed.Ward?.isActive) throw new ValidationError('A bed in an inactive ward cannot be assigned');
        const activeAssignment = await tx.attendance.findFirst({
          where: { bedId: bed.id, status: { in: ['pending', 'admitted'] } }, select: { id: true },
        });
        if (bed.isOccupied || activeAssignment) throw new ConflictError('The selected bed is already occupied');
        const reservation = await tx.bed.updateMany({ where: { id: bed.id, isOccupied: false }, data: { isOccupied: true } });
        if (reservation.count !== 1) throw new ConflictError('The selected bed was just allocated to another patient; refresh available beds');
        await tx.ward.update({ where: { id: bed.wardId }, data: { occupiedBeds: { increment: 1 } } });
      }

      const counterService = getCounterService();
      const encounter = await tx.attendance.create({
        data: {
          attendanceNumber: counterService.nextAttendanceNumber(),
          patientId: data.patientId,
          patientClassification,
          attendanceType: data.attendanceType,
          paymentMode: data.paymentMode,
          corporateAccountId: data.corporateAccountId,
          nhisCCC,
          insuranceProviderId,
          // Persist the same clinical assessment fields accepted by the encounter repository.
          // This service owns the atomic ANC/admission creation flow used by the API controller.
          complaints: data.complaints ?? data.complaint ?? '',
          medicalNotes: data.medicalNotes ?? data.complaint ?? '',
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
          ...(data.allergyReviewStatus && data.allergyReviewStatus !== 'not_reviewed'
            ? { allergyReviewedAt: new Date(), allergyReviewedById: userId }
            : {}),
          encounterCategory,
          bedId: data.bedId ?? null,
          wardId: data.wardId ?? null,
          status: 'pending',
          createdById: userId,
          dateTime: new Date(),
        },
        include: { Patient: true }
      });

      // 1. Maternal Logic (Passed tx to ensure atomicity)
      if (data.attendanceType === 'antenatal') await this.handleAntenatalEncounter(tx, encounter.id, data.patientId, userId);
      // Delivery and postnatal forms must record clinician-confirmed findings. Do not
      // pre-create records with assumed live birth, maternal wellbeing or breastfeeding status.
      // Their dedicated save endpoints create the clinical record after staff complete the form.

      // 3. Admission Logic
      if (shouldCreateAdmission && encounterCategory === 'ipd') {
        const createdAdmission = await tx.admission.create({
          data: {
            attendanceId: encounter.id,
            admissionNumber: counterService.nextAdmissionNumber(),
            admissionType: (admissionType as any) || 'emergency',
            admissionSource: (data.admissionSource as any) || 'opd'
          }
        });
        newAdmissionId = createdAdmission.id;
      }

      this.logInfo('Encounter created successfully', { encounterId: encounter.id, category: encounterCategory });
      return encounter;
    });
    if (newAdmissionId) {
      const admissionId = newAdmissionId;
      await this.notifySafely('admission', () => new NotificationService(this.prisma).sendAdmissionNotifications(admissionId));
    }
    return createdEncounter;
  }

  // ============================================
  // MATERNAL HANDLERS (Updated to accept `tx`)
  // ============================================
  private async handleAntenatalEncounter(tx: any, encounterId: string, patientId: string, userId: string) {
    // The automatic booking path must serialize on the same patient row as manual
    // booking creation; otherwise two concurrent encounter registrations can create
    // separate active pregnancies for one patient.
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`SELECT "id" FROM "Patient" WHERE "id" = ${patientId} FOR UPDATE`;
    } else if (typeof tx.$queryRawUnsafe === 'function') {
      await tx.$queryRawUnsafe('SELECT "id" FROM "Patient" WHERE "id" = $1 FOR UPDATE', patientId);
    }
    const existingBooking = await tx.antenatalBooking.findFirst({ where: { patientId, isActive: true, isCompleted: false } });
    const attendance = await tx.attendance.findUnique({ where: { id: encounterId }, select: { dateTime: true } });

    if (!existingBooking) {
      const booking = await tx.antenatalBooking.create({
        data: {
          patientId, attendanceId: encounterId, currentAttendanceId: encounterId, bookingDate: new Date(),
          gravida: 1, para: 0, riskLevel: 'low', riskFactors: [], isActive: true, isCompleted: false, createdById: userId,
          iptpDoses: {}, ttDoses: {}, previousCSection: false, malariaTested: false, malariaPositive: false,
          anaemiaDiagnosed: false, ironFolateGiven: false, itnGiven: false
        }
      });
      await tx.aNCVisit.create({
        data: {
          bookingId: booking.id, attendanceId: encounterId, visitNumber: 1, visitDate: attendance?.dateTime || new Date(), recordedById: userId,
          iptpGiven: false, ttGiven: false, ironGiven: false, folateGiven: false, calciumGiven: false,
          malariaTestDone: false, malariaTreatmentGiven: false, dangerSignsPresent: false, referralMade: false, oedema: false, dangerSignsList: []
        }
      });
    } else {
      const visitCount = await tx.aNCVisit.count({ where: { bookingId: existingBooking.id } });
      await tx.aNCVisit.create({
        data: {
          bookingId: existingBooking.id, attendanceId: encounterId, visitNumber: visitCount + 1, visitDate: attendance?.dateTime || new Date(), recordedById: userId,
          gravida: existingBooking.gravida, para: existingBooking.para,
          iptpGiven: false, ttGiven: false, ironGiven: false, folateGiven: false, calciumGiven: false,
          malariaTestDone: false, malariaTreatmentGiven: false, dangerSignsPresent: false, referralMade: false, oedema: false, dangerSignsList: []
        }
      });
      await tx.antenatalBooking.update({ where: { id: existingBooking.id }, data: { currentAttendanceId: encounterId } });
    }
  }

  // ============================================
  // ADMISSION & DISCHARGE (WRAPPED IN TRANSACTIONS)
  // ============================================
  async createFormalAdmission(data: CreateAdmissionDTO, userId: string) {
    if (!data.attendanceId) throw new ValidationError('An attendance/encounter is required to create an admission');

    let notifyAdmissionId: string | undefined;
    const admission = await this.prisma.$transaction(async (tx) => {
      const encounter = await tx.attendance.findUnique({
        where: { id: data.attendanceId },
        include: { Admission: true, Bed: { include: { Ward: true } } },
      });
      if (!encounter) throw new NotFoundError('Encounter', data.attendanceId);
      if (['discharged', 'referred', 'absconded', 'expired', 'completed', 'cancelled'].includes(encounter.status)) {
        throw new ConflictError('A closed encounter cannot be admitted; create or reopen the appropriate encounter first');
      }
      if (encounter.Admission && encounter.Admission.status !== 'cancelled') {
        // Repeated submissions return an active admission and never reserve the bed twice.
        return tx.admission.findUnique({
          where: { id: encounter.Admission.id },
          include: { attendance: { include: { Patient: true, Bed: true, Ward: true } } },
        });
      }
      // A cancelled admission may be reactivated only through this admission workflow.
      // Its cancellation audit entry remains in dailyNotes for traceability.

      // Prefer explicit bed/ward selections, but preserve compatibility with callers that
      // already assigned a bed to the attendance before creating the admission.
      const requestedBedId = data.bedId || encounter.bedId || undefined;
      const requestedWardId = data.wardId || encounter.wardId || undefined;
      let assignedBedId: string | null = encounter.bedId;
      let assignedWardId: string | null = encounter.wardId;

      if (requestedBedId) {
        const bed = await tx.bed.findUnique({
          where: { id: requestedBedId },
          select: { id: true, wardId: true, isOccupied: true, Ward: { select: { id: true, isActive: true } } },
        });
        if (!bed) throw new NotFoundError('Bed', requestedBedId);
        const targetWardId = requestedWardId || bed.wardId;
        if (bed.wardId !== targetWardId) {
          throw new ValidationError('The selected bed does not belong to the selected ward');
        }
        if (!bed.Ward?.isActive) throw new ValidationError('A bed in an inactive ward cannot be assigned');

        const otherActiveAssignment = await tx.attendance.findFirst({
          where: { id: { not: encounter.id }, bedId: bed.id, status: { in: ['pending', 'admitted'] } },
          select: { id: true },
        });
        if (otherActiveAssignment) throw new ConflictError('The selected bed is already assigned to another active patient');

        const alreadyAssignedToThisEncounter = encounter.bedId === bed.id;
        if (bed.isOccupied && !alreadyAssignedToThisEncounter) {
          throw new ConflictError('The selected bed is already occupied. Refresh the bed list and choose another bed.');
        }
        if (!bed.isOccupied) {
          const reservation = await tx.bed.updateMany({
            where: { id: bed.id, wardId: targetWardId, isOccupied: false },
            data: { isOccupied: true },
          });
          if (reservation.count !== 1) {
            throw new ConflictError('The selected bed was just allocated to another patient; refresh available beds');
          }
          await tx.ward.update({ where: { id: targetWardId }, data: { occupiedBeds: { increment: 1 } } });
        }
        assignedBedId = bed.id;
        assignedWardId = targetWardId;
      } else if (data.wardId) {
        // Reject an explicitly submitted ward without a bed, but preserve legacy callers
        // when the attendance already has a ward reference and no bed was selected.
        throw new ValidationError('Select a bed in the chosen ward before completing admission');
      }

      const admissionDate = data.admissionDate ? new Date(data.admissionDate as any) : new Date();
      if (Number.isNaN(admissionDate.getTime())) throw new ValidationError('A valid admission date is required');

      const medicalNotes = data.admissionNotes
        ? [encounter.medicalNotes, data.admissionNotes].filter(Boolean).join('\n\n')
        : encounter.medicalNotes;

      const transition = await tx.attendance.updateMany({
        where: { id: encounter.id, status: encounter.status },
        data: {
          status: 'admitted',
          encounterCategory: 'ipd',
          ...(assignedBedId ? { bedId: assignedBedId } : {}),
          ...(assignedWardId ? { wardId: assignedWardId } : {}),
          ...(data.admissionNotes ? { medicalNotes } : {}),
          updatedById: userId,
        },
      });
      if (transition.count !== 1) {
        throw new ConflictError('The encounter changed while admission was being processed. Refresh and try again.');
      }

      const admissionNote = String(data.admissionNotes || '').trim();
      const existingDailyNotes = Array.isArray(encounter.Admission?.dailyNotes)
        ? [...(encounter.Admission.dailyNotes as any[])]
        : [];
      const initialDailyNotes = admissionNote
        ? [...existingDailyNotes, {
            id: `admission-note-${data.attendanceId}-${admissionDate.getTime()}`,
            noteType: data.admissionType === 'detention_observation' ? 'detention_observation' : 'admission',
            notes: admissionNote,
            recordedBy: userId,
            recordedAt: admissionDate.toISOString(),
          }]
        : existingDailyNotes;

      if (encounter.Admission?.status === 'cancelled') {
        return tx.admission.update({
          where: { id: encounter.Admission.id },
          data: {
            status: 'active',
            cancelledAt: null,
            cancelledById: null,
            cancellationReason: null,
            dischargeDate: null,
            dischargeStatus: null,
            admissionType: (data.admissionType as any) || encounter.Admission.admissionType,
            admissionSource: (data.admissionSource as any) || encounter.Admission.admissionSource,
            admissionDate,
            dailyNotes: initialDailyNotes.length ? initialDailyNotes : undefined,
          },
          include: { attendance: { include: { Patient: true, Bed: true, Ward: true } } },
        });
      }

      const created = await tx.admission.create({
        data: {
          attendanceId: data.attendanceId,
          admissionNumber: getCounterService().nextAdmissionNumber(),
          admissionType: (data.admissionType as any) || 'emergency',
          admissionSource: (data.admissionSource as any) || 'home',
          admissionDate,
          status: 'active',
          dailyNotes: initialDailyNotes.length ? initialDailyNotes : undefined,
        },
        include: { attendance: { include: { Patient: true, Bed: true, Ward: true } } },
      });
      notifyAdmissionId = created.id;
      return created;
    });
    if (notifyAdmissionId) {
      const admissionId = notifyAdmissionId;
      await this.notifySafely('admission', () => new NotificationService(this.prisma).sendAdmissionNotifications(admissionId));
    }
    return admission;
  }

  async dischargeFromEncounter(encounterId: string, dischargeData: any, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const encounter = await tx.attendance.findUnique({
        where: { id: encounterId },
        include: { Admission: true, Patient: true },
      });
      if (!encounter) throw new NotFoundError('Encounter', encounterId);

      const terminal = ['discharged', 'referred', 'absconded', 'expired', 'completed', 'cancelled'];
      if (terminal.includes(encounter.status)) {
        throw new ValidationError(`Cannot discharge: encounter is already "${encounter.status}"`);
      }
      // A counter ticket has no admission, ward stay or clinical outcome to discharge.
      if (encounter.attendanceType === 'walk_in') {
        throw new ValidationError('A counter ticket is closed by completing it, not by discharge');
      }
      const dischargeDate = dischargeData.dischargeDate ? new Date(dischargeData.dischargeDate) : new Date();
      if (Number.isNaN(dischargeDate.getTime())) throw new ValidationError('A valid discharge date is required');
      const dischargeStatus = dischargeData.dischargeStatus || 'home';
      const allowedDischargeStatuses = ['home', 'transfer', 'expired', 'against_medical_advice'];
      if (!allowedDischargeStatuses.includes(dischargeStatus)) {
        throw new ValidationError(`dischargeStatus must be one of: ${allowedDischargeStatuses.join(', ')}`);
      }

      const transition = await tx.attendance.updateMany({
        where: { id: encounterId, status: encounter.status },
        data: { status: 'discharged', bedId: null, updatedById: userId },
      });
      if (transition.count !== 1) {
        throw new ValidationError('Encounter changed while discharge was being processed. Refresh and try again.');
      }

      if (encounter.Admission && !encounter.Admission.dischargeDate) {
        const existingNotes = Array.isArray(encounter.Admission.dailyNotes)
          ? (encounter.Admission.dailyNotes as any[])
          : [];
        await tx.admission.update({
          where: { id: encounter.Admission.id },
          data: {
            dischargeDate,
            dischargeStatus: dischargeStatus as any,
            dailyNotes: [
              ...existingNotes,
              {
                id: Date.now().toString(),
                notes: `Discharged. Summary: ${dischargeData.dischargeSummary || 'None'}`,
                noteType: 'discharge',
                createdBy: userId,
                createdAt: new Date().toISOString(),
              },
            ],
          },
        });
      }

      await releaseBedForAttendance(tx, { id: encounter.id, bedId: encounter.bedId });

      await tx.notification.create({
        data: {
          userId,
          title: 'Patient Discharged',
          message: `${encounter.Patient?.surname ?? 'Counter customer'} ${encounter.Patient?.otherNames ?? ''} discharged.`,
          type: 'clinical',
          priority: 'medium',
          actionType: 'discharge',
          actionId: encounterId,
        },
      });

      return { message: 'Patient discharged successfully', dischargeDate };
    });
  }

// POST-VISIT TRANSITIONS
  // ============================================

  /**
   * Refer an attendance to another facility.
   * - Creates the ReferralRecord (via ReferralService so outgoing referrals
   *   stay consistent with the rest of the referral module)
   * - Sets attendance.status = 'referred'
   * - Closes the admission (if any) with dischargeStatus='transfer'
   * - Frees the bed
   */
  async referFromEncounter(encounterId: string, data: {
    referredToFacility: string;
    referralReason: string;
    referredToDoctor?: string;
    referredToDepartment?: string;
    referralNotes?: string;
    urgency?: 'routine' | 'urgent' | 'stat';
    referralDate?: string | Date;
  }, userId: string) {
    const referredToFacility = data.referredToFacility?.trim();
    const referralReason = data.referralReason?.trim();
    if (!referredToFacility) throw new ValidationError('referredToFacility is required');
    if (!referralReason) throw new ValidationError('referralReason is required');

    // Referral creation and every encounter side effect must commit or roll back together.
    return this.prisma.$transaction(async (tx) => {
      const encounter = await tx.attendance.findUnique({
        where: { id: encounterId },
        include: { Admission: true, Patient: true, referral: true },
      });
      if (!encounter) throw new NotFoundError('Encounter', encounterId);

      const terminal = ['discharged', 'referred', 'absconded', 'expired', 'completed', 'cancelled'];
      if (terminal.includes(encounter.status)) {
        throw new ValidationError(`Cannot refer: encounter is already "${encounter.status}"`);
      }
      if (encounter.referral) {
        throw new ValidationError(
          `This encounter already has referral ${encounter.referral.referralNumber}`,
        );
      }
      // A referral is sent in a named patient's name, so a counter ticket cannot be referred.
      if (!encounter.patientId) {
        throw new ValidationError('A referral needs a registered patient. Register this counter customer first.');
      }

      // The unique attendanceId constraint is a final safeguard against two concurrent
      // referrals for the same encounter. If anything later fails, this insert rolls back.
      const referral = await tx.referralRecord.create({
        data: {
          referralNumber: getCounterService().nextReferralNumber(),
          patientId: encounter.patientId,
          attendanceId: encounterId,
          referralType: 'outgoing',
          referralReason,
          referredToFacility,
          referredToDoctor: data.referredToDoctor?.trim() || undefined,
          referredToDepartment: data.referredToDepartment?.trim() || undefined,
          referralNotes: data.referralNotes?.trim() || undefined,
          urgency: data.urgency ?? 'routine',
          referralDate: data.referralDate ? new Date(data.referralDate) : undefined,
          status: 'pending',
          createdById: userId,
        },
        include: {
          patient: { select: { id: true, surname: true, otherNames: true, folderNumber: true } },
          createdBy: { select: { fullName: true, role: true } },
        },
      });

      // Close admission (transfer) within the same transaction.
      if (encounter.Admission && !encounter.Admission.dischargeDate) {
        const existingNotes = Array.isArray(encounter.Admission.dailyNotes)
          ? (encounter.Admission.dailyNotes as any[])
          : [];
        await tx.admission.update({
          where: { id: encounter.Admission.id },
          data: {
            dischargeDate: new Date(),
            dischargeStatus: 'transfer',
            dailyNotes: [
              ...existingNotes,
              {
                id: Date.now().toString(),
                noteType: 'referral',
                notes: `Referred to ${referredToFacility}. Reason: ${referralReason}`,
                createdBy: userId,
                createdAt: new Date().toISOString(),
              },
            ],
          },
        });
      }

      // Free the bed and reconcile occupancy in the same transaction as the referral.
      await releaseBedForAttendance(tx, { id: encounter.id, bedId: encounter.bedId });

      // Conditional status update prevents an older request overwriting a concurrent change.
      const attendanceUpdate = await tx.attendance.updateMany({
        where: { id: encounterId, status: encounter.status },
        data: { status: 'referred', bedId: null, updatedById: userId },
      });
      if (attendanceUpdate.count !== 1) {
        throw new ValidationError('Encounter changed while referral was being saved. Refresh and try again.');
      }
      const updated = await tx.attendance.findUniqueOrThrow({ where: { id: encounterId } });

      await tx.notification.create({
        data: {
          userId,
          title: 'Patient Referred',
          message: `${encounter.Patient?.surname ?? 'Counter customer'} ${encounter.Patient?.otherNames ?? ''} referred to ${referredToFacility}.`,
          type: 'clinical',
          priority: data.urgency === 'stat' ? 'urgent' : data.urgency === 'urgent' ? 'high' : 'medium',
          actionType: 'referral',
          // The destination page is the encounter, not the referral record.
          actionId: encounterId,
        },
      });

      this.logInfo('Encounter referred', { encounterId, referralId: referral.id, userId });
      return { attendance: updated, referral };
    });
  }

  /**
   * Mark an attendance as absconded (patient left without formal discharge).
   * - Sets attendance.status = 'absconded'
   * - Closes the admission (if any) with dischargeStatus='against_medical_advice'
   * - Frees the bed
   */
  async abscondFromEncounter(encounterId: string, data: { notes?: string; abscondDate?: string | Date }, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const encounter = await tx.attendance.findUnique({
        where: { id: encounterId },
        include: { Admission: true, Patient: true },
      });
      if (!encounter) throw new NotFoundError('Encounter', encounterId);

      const terminal = ['discharged', 'referred', 'absconded', 'expired', 'completed', 'cancelled'];
      if (terminal.includes(encounter.status)) {
        throw new ValidationError(`Cannot mark absconded: encounter is already "${encounter.status}"`);
      }

      const transition = await tx.attendance.updateMany({
        where: { id: encounterId, status: encounter.status },
        data: { status: 'absconded', bedId: null, updatedById: userId, medicalNotes: [encounter.medicalNotes?.trim(), `[${(data.abscondDate ? new Date(data.abscondDate) : new Date()).toISOString()}] Patient absconded. ${data.notes?.trim() || 'No additional circumstances recorded.'}`].filter(Boolean).join('\n\n') },
      });
      if (transition.count !== 1) {
        throw new ValidationError('Encounter changed while absconding was being processed. Refresh and try again.');
      }

      if (encounter.Admission && !encounter.Admission.dischargeDate) {
        const existingNotes = Array.isArray(encounter.Admission.dailyNotes)
          ? (encounter.Admission.dailyNotes as any[])
          : [];
        await tx.admission.update({
          where: { id: encounter.Admission.id },
          data: {
            dischargeDate: data.abscondDate ? new Date(data.abscondDate) : new Date(),
            dischargeStatus: 'against_medical_advice',
            dailyNotes: [
              ...existingNotes,
              {
                id: Date.now().toString(),
                noteType: 'absconded',
                notes: `Patient absconded. ${data.notes || ''}`.trim(),
                createdBy: userId,
                createdAt: new Date().toISOString(),
              },
            ],
          },
        });
      }

      await releaseBedForAttendance(tx, { id: encounter.id, bedId: encounter.bedId });

      this.logInfo('Encounter absconded', { encounterId, userId, notes: data.notes });
      return tx.attendance.findUniqueOrThrow({ where: { id: encounterId } });
    });
  }

/**
   * Mark an OPD visit as completed.
   * Refuses if an active admission exists — that must be discharged/referred/absconded first.
   */
  /**
   * Record a confirmed death against the active encounter. This is a clinical outcome,
   * not an ordinary discharge; retain the patient and encounter history.
   */
  async recordDeathFromEncounter(encounterId: string, data: {
    deathDateTime: string | Date; deathLocation: string; deathCause?: string; notes?: string;
  }, userId: string) {
    const deathDateTime = new Date(data.deathDateTime);
    const deathLocation = String(data.deathLocation || '').trim();
    if (Number.isNaN(deathDateTime.getTime())) throw new ValidationError('A valid date and time of death is required');
    if (!deathLocation) throw new ValidationError('Location of death is required');
    return this.prisma.$transaction(async (tx) => {
      const encounter = await tx.attendance.findUnique({ where: { id: encounterId }, include: { Admission: true, Patient: true } });
      if (!encounter) throw new NotFoundError('Encounter', encounterId);
      if (!encounter.patientId || !encounter.Patient) throw new ValidationError('Death can only be recorded for a registered patient');
      if (['discharged', 'referred', 'absconded', 'completed', 'cancelled', 'expired'].includes(encounter.status)) {
        throw new ValidationError(`Cannot record death: encounter is already "${encounter.status}"`);
      }
      if (deathDateTime > new Date()) throw new ValidationError('Date and time of death cannot be in the future');
      const transition = await tx.attendance.updateMany({
        where: { id: encounterId, status: encounter.status },
        data: { status: 'expired', clinicalOutcome: 'deceased', deathDateTime, deathLocation,
          deathCause: data.deathCause?.trim() || null, deathNotes: data.notes?.trim() || null,
          deathRecordedById: userId, bedId: null, updatedById: userId },
      });
      if (transition.count !== 1) throw new ConflictError('Encounter changed while death was being recorded. Refresh and try again.');
      if (encounter.Admission && !encounter.Admission.dischargeDate) {
        const existingNotes = Array.isArray(encounter.Admission.dailyNotes) ? encounter.Admission.dailyNotes as any[] : [];
        await tx.admission.update({ where: { id: encounter.Admission.id }, data: {
          dischargeDate: deathDateTime, dischargeStatus: 'expired',
          dailyNotes: [...existingNotes, { id: `death-${encounterId}-${deathDateTime.getTime()}`,
            noteType: 'death', notes: `Death recorded at ${deathLocation}. Cause: ${data.deathCause?.trim() || 'Not established'}. ${data.notes?.trim() || ''}`.trim(),
            createdBy: userId, createdAt: new Date().toISOString() }],
        } });
      }
      await tx.patient.update({ where: { id: encounter.patientId }, data: { isDeceased: true, deceasedAt: deathDateTime } });
      await releaseBedForAttendance(tx, { id: encounter.id, bedId: encounter.bedId });
      this.logInfo('Patient death recorded', { encounterId, patientId: encounter.patientId, userId, deathDateTime: deathDateTime.toISOString() });
      return tx.attendance.findUniqueOrThrow({ where: { id: encounterId } });
    });
  }

  async completeEncounter(encounterId: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const encounter = await tx.attendance.findUnique({
        where: { id: encounterId },
        include: { Admission: true },
      });
      if (!encounter) throw new NotFoundError('Encounter', encounterId);

      const terminal = ['discharged', 'referred', 'absconded', 'expired', 'completed', 'cancelled'];
      if (terminal.includes(encounter.status)) {
        throw new ValidationError(`Cannot complete: encounter is already "${encounter.status}"`);
      }
      if (encounter.Admission && !encounter.Admission.dischargeDate) {
        throw new ValidationError(
          'Cannot complete while an admission is active. Discharge, refer, or mark absconded first.',
        );
      }
      // A registered OPD consultation must be clinically signed before it can be closed.
      // Counter walk-ins remain on their existing counter workflow and do not require a signature.
      if (
        encounter.encounterCategory === 'opd' &&
        encounter.attendanceType !== 'walk_in' &&
        !encounter.finalizedAt
      ) {
        throw new ValidationError('Finalize and sign the clinical record before completing this OPD attendance.');
      }

      // A registered OPD visit cannot be closed while ordered clinical work is still open.
      // Cancelled orders count as resolved; prescribed medicines must be dispensed/administered
      // or explicitly cancelled by an authorised user before the visit can be closed.
      if (encounter.encounterCategory === 'opd' && encounter.attendanceType !== 'walk_in') {
        const [pendingLabs, pendingScans, pendingMedications, pendingProcedures] = await Promise.all([
          tx.labTest.count({ where: { attendanceId: encounterId, status: { in: ['requested', 'in_progress'] } } }),
          tx.scan.count({ where: { attendanceId: encounterId, status: { in: ['requested', 'in_progress'] } } }),
          tx.medication.count({ where: { attendanceId: encounterId, status: 'prescribed' } }),
          tx.procedure.count({ where: { attendanceId: encounterId, status: { in: ['scheduled', 'in_progress'] } } }),
        ]);
        const outstanding: string[] = [];
        if (pendingLabs) outstanding.push(`${pendingLabs} laboratory test(s)`);
        if (pendingScans) outstanding.push(`${pendingScans} scan(s)`);
        if (pendingMedications) outstanding.push(`${pendingMedications} prescribed medicine(s) awaiting dispensing`);
        if (pendingProcedures) outstanding.push(`${pendingProcedures} procedure(s)`);
        if (outstanding.length) {
          throw new ValidationError(
            `Cannot complete attendance while clinical work remains outstanding: ${outstanding.join(', ')}. Complete or cancel each order first.`,
          );
        }
      }

      // Claim completion conditionally to avoid a stale request completing an encounter
      // after another staff member has already changed its lifecycle state.
      const transition = await tx.attendance.updateMany({
        where: { id: encounterId, status: encounter.status },
        data: { status: 'completed', bedId: null, updatedById: userId },
      });
      if (transition.count !== 1) {
        throw new ValidationError('Encounter changed while completion was being saved. Refresh and try again.');
      }
      await releaseBedForAttendance(tx, { id: encounter.id, bedId: encounter.bedId });

      return tx.attendance.findUniqueOrThrow({ where: { id: encounterId } });
    });
  }


  
  async convertDetentionToFormalIPD(encounterId: string, data: ConvertDetentionToIPDDTO, userId: string) {
    const decisionReason = String(data.decisionReason || '').trim();
    const clinicalNotes = String(data.clinicalNotes || '').trim();
    if (!decisionReason) throw new ValidationError('Document the clinical reason for converting detention to formal IPD');
    const allowedAdmissionTypes = ['elective', 'emergency', 'transfer'];
    if (!allowedAdmissionTypes.includes(data.admissionType)) {
      throw new ValidationError(`admissionType must be one of: ${allowedAdmissionTypes.join(', ')}`);
    }

    return this.prisma.$transaction(async (tx) => {
      const encounter = await tx.attendance.findUnique({
        where: { id: encounterId },
        include: { Admission: true, Patient: true },
      });
      if (!encounter || !encounter.Admission || encounter.Admission.admissionType !== 'detention_observation') {
        throw new ValidationError('Only detention/observation patients can be converted');
      }
      if (
        ['discharged', 'referred', 'absconded', 'expired', 'completed', 'cancelled'].includes(encounter.status) ||
        encounter.Admission.dischargeDate
      ) {
        throw new ConflictError('A closed detention encounter cannot be converted to formal IPD');
      }

      const existingNotes = Array.isArray(encounter.Admission.dailyNotes)
        ? (encounter.Admission.dailyNotes as any[])
        : [];
      const conversionDate = new Date();
      const admissionUpdate = await tx.admission.updateMany({
        where: {
          id: encounter.Admission.id,
          admissionType: 'detention_observation',
          dischargeDate: null,
        },
        data: {
          admissionType: data.admissionType,
          dailyNotes: [
            ...existingNotes,
            {
              id: `conversion-${encounter.Admission.id}-${conversionDate.getTime()}`,
              notes: `Converted to formal IPD. Reason: ${decisionReason}${clinicalNotes ? ` Clinical notes: ${clinicalNotes}` : ''}`,
              noteType: 'conversion',
              createdBy: userId,
              createdAt: conversionDate.toISOString(),
            },
          ],
        },
      });
      if (admissionUpdate.count !== 1) {
        throw new ConflictError('The detention admission changed while conversion was being processed. Refresh and try again.');
      }

      const attendanceUpdate = await tx.attendance.updateMany({
        where: { id: encounterId, status: encounter.status },
        data: {
          status: 'admitted',
          encounterCategory: 'ipd',
          serviceCategory: 'ipd',
          medicalNotes: [
            encounter.medicalNotes?.trim(),
            `[${conversionDate.toISOString()}] Converted from detention/observation to formal IPD. Reason: ${decisionReason}${clinicalNotes ? ` Clinical notes: ${clinicalNotes}` : ''}`,
          ].filter(Boolean).join('\n\n'),
          updatedById: userId,
        },
      });
      if (attendanceUpdate.count !== 1) {
        throw new ConflictError('The encounter changed while conversion was being processed. Refresh and try again.');
      }

      const admission = await tx.admission.findUniqueOrThrow({
        where: { id: encounter.Admission.id },
      });
      return { success: true, admission, message: `Converted to ${data.admissionType}` };
    });
  }

  // ============================================
  // PHARMACY (FIXED RACE CONDITION)
  // ============================================
  async startMedicationDispensing(encounterId: string, medicationId: string, userId: string) { return this.repository.startMedicationDispensing(encounterId, medicationId, userId); }

  async dispenseMedication(encounterId: string, medicationId: string, quantity: number, userId: string, batchNumber?: string, expiryDate?: Date, issuingDepartmentId?: string) {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      throw new ValidationError('Dispensed quantity must be a positive whole number');
    }
    // Keep the public service entry point on the same atomic repository path used by
    // medication status updates, avoiding two competing implementations of stock deduction.
    return this.repository.updateMedication(encounterId, medicationId, {
      status: 'dispensed',
      quantity,
      batchNumber,
      expiryDate,
      issuingDepartmentId,
    }, userId);
  }

  // ============================================
  // STANDARD CRUD & WORKLISTS (Delegated to Repository)
  // ============================================
  async getEncounterById(id: string) {
    const encounter = await this.repository.findById(id);
    if (!encounter) throw new NotFoundError('Encounter', id);
    return encounter;
  }

  async getEncounters(filters: any) { return this.repository.findManyEncounters(filters); }
  async updateEncounter(id: string, data: UpdateEncounterDTO, userId: string) { return this.repository.updateEncounter(id, data, userId); }
  async finalizeClinicalRecord(id: string, userId: string) { return this.repository.finalizeClinicalRecord(id, userId); }
  async updateEncounterStatus(id: string, status: string, userId: string) {
    // Completion must pass the same active-admission and terminal-state checks as
    // the dedicated endpoint. Other clinical transitions have their own workflows.
    if (status === 'completed') return this.completeEncounter(id, userId);
    return this.repository.updateStatus(id, status, userId);
  }
  async deleteEncounter(id: string) { return this.repository.delete(id); }
  
  // Clinical Sub-resources
  async addDiagnosis(id: string, data: AddDiagnosisDTO, userId: string) { return this.repository.addDiagnosis(id, data, userId); }
  async updateDiagnosis(id: string, diagnosisRowId: string, data: any, userId?: string) { return this.repository.updateDiagnosis(id, diagnosisRowId, data, userId); }
  async setPrimaryDiagnosis(id: string, diagnosisId: string, userId: string) { return this.addDiagnosis(id, { diagnosisId, diagnosisType: 'primary' }, userId); }
  async removeDiagnosis(id: string, diagnosisId: string, userId?: string) { return this.repository.removeDiagnosis(id, diagnosisId, userId); }
  
  /** Latest vitals reading for each of many encounters in ONE query (the nursing board used to ask once per patient). */
  async getLatestVitals(ids: string[]) {
    if (ids.length === 0) return [];
    return this.prisma.vitals.findMany({
      where: { attendanceId: { in: ids.slice(0, 200) } },
      distinct: ['attendanceId'],
      orderBy: [{ attendanceId: 'asc' }, { recordedAt: 'desc' }],
    });
  }

  async getVitalsByEncounter(id: string) { return this.prisma.vitals.findMany({ where: { attendanceId: id }, include: { User: { select: { id: true, fullName: true, username: true } } }, orderBy: { recordedAt: 'desc' } }); }

  /**
   * Every vitals reading for many encounters in ONE query. The patient history tab used to
   * ask once per visit, so a patient with 40 visits cost 40 requests on open.
   */
  async getVitalsByEncounters(ids: string[]) {
    if (ids.length === 0) return [];
    return this.prisma.vitals.findMany({
      where: { attendanceId: { in: ids.slice(0, 200) } },
      include: { User: { select: { id: true, fullName: true, username: true } } },
      orderBy: { recordedAt: 'desc' },
      take: 2000,
    });
  }

  async startVitalsTask(id: string, userId: string) { return this.repository.startVitalsTask(id, userId); }
  async addVitals(id: string, data: AddVitalsDTO, userId: string) { return this.repository.addVitals(id, data, userId); }
  async updateVitals(id: string, data: any, userId?: string) { return this.repository.updateVitals(id, data, userId); }
  async deleteVitals(id: string, userId?: string) { return this.repository.deleteVitals(id, userId); }
  
  async addPrescription(id: string, data: AddPrescriptionDTO, userId: string) { return this.repository.addPrescription(id, data, userId); }
  async updateMedication(encounterId: string, medId: string, data: any, userId: string) { return this.repository.updateMedication(encounterId, medId, data, userId); }
  async removeMedication(id: string, medId: string, userId: string, options: any = {}) { return this.repository.removeMedication(id, medId, userId, options); }
  
  async addLabTest(id: string, data: AddLabTestDTO, userId: string) { return this.repository.addLabTest(id, data, userId); }
  async updateLabTestStatus(labId: string, status: string, results: any, userId: string) {
    const updated = await this.repository.updateLabTestStatus(labId, status, results, userId);
    if (status === 'completed') await this.notifySafely('lab result', () => new NotificationService(this.prisma).sendLabResultNotifications(labId));
    return updated;
  }

  /** Notifications are best-effort: they must never fail the clinical action that triggered them. */
  private async notifySafely(label: string, send: () => Promise<unknown>) {
    try { await send(); } catch (error) { this.logError(`Could not send ${label} notification`, error as Error); }
  }
  async removeLabTest(id: string, labId: string, userId: string) { return this.repository.removeLabTest(id, labId, userId); }
  
  async addScan(id: string, data: AddScanDTO, userId: string) { return this.repository.addScan(id, data, userId); }
  async updateScanStatus(scanId: string, status: string, results: any, userId: string) { return this.repository.updateScanStatus(scanId, status, results, userId); }
  async removeScan(id: string, scanId: string, userId: string) { return this.repository.removeScan(id, scanId, userId); }
  
  async addProcedure(id: string, data: AddProcedureDTO, userId: string) { return this.repository.addProcedure(id, data, userId); }
  async updateProcedureStatus(procedureId: string, status: string, data: any, userId: string) { return this.repository.updateProcedureStatus(procedureId, status, data, userId); }
  async removeProcedure(id: string, procId: string, userId: string) { return this.repository.removeProcedure(id, procId, userId); }
  
  async addService(id: string, data: AddServiceDTO, userId: string) { return this.repository.addService(id, data, userId); }
  async addServices(id: string, items: any[], userId: string) { return this.repository.addServices(id, items, userId); }
  async removeService(id: string, servId: string, userId?: string) { return this.repository.removeService(id, servId, userId); }

  // Admissions & IPD
  async getAllAdmissions(filters: any) { return this.repository.getAllAdmissions(filters); }
  async getAdmissionStatistics() { return this.repository.getAdmissionStatistics(); }
  async getFormalIPDPatients(filters: any) { return this.repository.getAllAdmissions({ ...filters, excludeDetention: true }); }
  async getDetentionPatients(filters: any) {
    const result = await this.repository.getAllAdmissions({ ...filters, admissionType: 'detention_observation' });
    const readyForDecision = await this.repository.countReadyForDecision(24);
    const requiresIPDDecision = await this.repository.countReadyForDecision(48);
    return { ...result, summary: { total: result.total, readyForDecision, requiresIPDDecision } };
  }
  async getAdmissionById(id: string) {
    const admission = await this.repository.getAdmissionById(id);
    if (!admission) throw new NotFoundError('Admission', id);
    return admission;
  }
  async getAdmissionsByPatientId(patientId: string, filters: any) { return this.repository.getAdmissionsByPatientId(patientId, filters); }
  async updateAdmission(id: string, data: any, userId: string) { return this.repository.updateAdmission(id, data, userId); }
  async deleteAdmission(id: string, userId: string, reason: string) { return this.repository.deleteAdmission(id, userId, reason); }
  async addDailyNotes(id: string, data: AddDailyNoteDTO, userId: string) { return this.repository.addDailyNotes(id, data, userId); }
  async getBedOccupancy() { return this.repository.getBedOccupancy(); }
   async getDaycasePatients(filters: any) {
    return this.repository.findManyEncounters({ ...filters, encounterCategory: 'daycase' });
  }
  async convertDaycaseToIPD(id: string, data: any, userId: string) { return this.createFormalAdmission({ ...data, attendanceId: id }, userId); }

  // Worklists
  // The cache key has to carry the view and the date range: two clinicians, one on today's
  // pending queue and one on last Tuesday's completed work, must not be served each other's rows.
  private worklistCacheKey(name: string, query: WorklistQuery = {}) {
    const view = query.view || 'pending';
    const from = query.dateFrom ? query.dateFrom.toISOString().slice(0, 10) : '';
    const to = query.dateTo ? query.dateTo.toISOString().slice(0, 10) : '';
    const types = (query.attendanceTypes ?? []).slice().sort().join('+');
    return `worklist:${name}:${view}:${from}:${to}${types ? `:${types}` : ''}`;
  }

  async getVitalsWorklist(query: WorklistQuery = {}) { return cached(this.worklistCacheKey('vitals', query), WORKLIST_CACHE_MS, () => this.repository.getVitalsWorklist(query)); }
  async getMedicalWorklist(query: WorklistQuery = {}) { return cached(this.worklistCacheKey('medical', query), WORKLIST_CACHE_MS, () => this.repository.getMedicalWorklist(query)); }
  async getOutstandingResultsWorklist(query: WorklistQuery = {}) { return cached(this.worklistCacheKey('outstanding', query), WORKLIST_CACHE_MS, () => this.repository.getOutstandingResultsWorklist(query)); }
  async getLabWorklist(query: WorklistQuery = {}) { return cached(this.worklistCacheKey('lab', query), WORKLIST_CACHE_MS, () => this.repository.getLabWorklist(query)); }
  async getPharmacyWorklist(query: WorklistQuery = {}) { return cached(this.worklistCacheKey('pharmacy', query), WORKLIST_CACHE_MS, () => this.repository.getPharmacyWorklist(query)); }
  async getRadiologyWorklist(query: WorklistQuery = {}) { return cached(this.worklistCacheKey('scans', query), WORKLIST_CACHE_MS, () => this.repository.getRadiologyWorklist(query)); }
  async getProceduresWorklist(query: WorklistQuery = {}) { return cached(this.worklistCacheKey('procedures', query), WORKLIST_CACHE_MS, () => this.repository.getProceduresWorklist(query)); }
  async startMaternalTask(id: string, userId: string) { return this.repository.startMaternalTask(id, userId); }
  async getMaternalWorklist(query: WorklistQuery = {}) { return cached(this.worklistCacheKey('maternal', query), WORKLIST_CACHE_MS, () => this.repository.getMaternalWorklist(query)); }
  // Shown on every dashboard/sidebar: computed at most once every 15 s however many users ask
  async getWorklistSummary() {
    return cached('worklist:summary', 15_000, () => this.computeWorklistSummary());
  }

  private async computeWorklistSummary() {
    const [vitals, medical, lab, pharmacy, scans, theatre] = await Promise.all([
      this.getVitalsWorklist(), this.getMedicalWorklist(), this.getLabWorklist(),
      this.getPharmacyWorklist(), this.getRadiologyWorklist(), this.getProceduresWorklist()
    ]);
    return {
      vitals: { count: vitals.pending }, medical: { count: medical.pending }, lab: { count: lab.pending },
      pharmacy: { count: pharmacy.pending }, scans: { count: scans.pending }, theatre: { count: theatre.scheduled },
      total: vitals.pending + medical.pending + lab.pending + pharmacy.pending + scans.pending + theatre.scheduled
    };
  }

  // ✅ FIXED: Prisma groupBy syntax error
  // Counts over the whole visit table are the slowest dashboard query at 1M visits (~0.7 s).
  // Cached for 30 s per date range and shared by everyone who asks at the same time.
  // Consumable stock use: keep controller calls on the transactional repository workflow.
  async getConsumableUses(encounterId: string) {
    return this.repository.getConsumableUses(encounterId);
  }

  async recordConsumableUse(
    encounterId: string,
    data: { stockItemId: string; quantity: number; notes?: string },
    userId: string,
  ) {
    if (!data?.stockItemId?.trim()) throw new ValidationError('Stock item is required');
    if (!Number.isSafeInteger(Number(data.quantity)) || Number(data.quantity) <= 0) {
      throw new ValidationError('Quantity must be a positive whole number');
    }
    return this.repository.recordConsumableUse(encounterId, data.stockItemId, Number(data.quantity), data.notes, userId);
  }

  async updateConsumableUse(
    encounterId: string,
    transactionId: string,
    data: { stockItemId: string; quantity: number; notes?: string },
    userId: string,
  ) {
    if (!data?.stockItemId?.trim()) throw new ValidationError('Stock item is required');
    if (!Number.isSafeInteger(Number(data.quantity)) || Number(data.quantity) <= 0) {
      throw new ValidationError('Quantity must be a positive whole number');
    }
    return this.repository.updateConsumableUse(
      encounterId, transactionId, data.stockItemId, Number(data.quantity), data.notes, userId,
    );
  }

  async deleteConsumableUse(encounterId: string, transactionId: string, userId: string) {
    return this.repository.deleteConsumableUse(encounterId, transactionId, userId);
  }

  async getEncounterStats(dateFrom?: Date, dateTo?: Date) {
    const key = `encounter-stats:${dateFrom?.toISOString() ?? ''}:${dateTo?.toISOString() ?? ''}`;
    return cached(key, 30_000, () => this.computeEncounterStats(dateFrom, dateTo));
  }

  private async computeEncounterStats(dateFrom?: Date, dateTo?: Date) {
    const where: any = {};
    if (dateFrom || dateTo) {
      where.dateTime = {};
      if (dateFrom) where.dateTime.gte = dateFrom;
      if (dateTo) where.dateTime.lte = dateTo;
    }

    const [total, byType, byStatus, byPaymentMode] = await Promise.all([
      this.prisma.attendance.count({ where }),
      this.prisma.attendance.groupBy({ by: ['attendanceType'], where, _count: { id: true } }),
      this.prisma.attendance.groupBy({ by: ['status'], where, _count: { id: true } }),
      this.prisma.attendance.groupBy({ by: ['paymentMode'], where, _count: { id: true } })
    ]);

    return {
      total,
      byType: byType.map(i => ({ type: i.attendanceType, count: i._count.id })),
      byStatus: byStatus.map(i => ({ status: i.status, count: i._count.id })),
      byPaymentMode: byPaymentMode.map(i => ({ mode: i.paymentMode, count: i._count.id }))
    };
  }

  private calculateAge(dateOfBirth: Date): number {
    const today = new Date(); const birthDate = new Date(dateOfBirth);
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) age--;
    return age;
  }
}