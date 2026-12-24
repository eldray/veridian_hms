import { Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { BaseController } from '../../shared/base/BaseController';
import { appendAuditLogWithinTransaction } from '../../services/auditChain';

interface AuthRequest extends Request { user?: { id?: string; role?: string } }

const allowedResults = ['pending', 'positive', 'negative', 'invalid', 'inconclusive'];
const allowedStatuses = ['not_started', 'counselling', 'testing', 'completed', 'declined'];
const allowedLinkage = ['not_assessed', 'not_applicable', 'referred', 'linked', 'declined', 'unable_to_contact'];
/**
 * HTS entries can be edited or deleted while the attendance is still open (the same statuses that accept
 * other medical entries: pending, in progress, admitted). Once it is completed or otherwise closed they are locked.
 */
const EDITABLE_ATTENDANCE_STATUSES = ['pending', 'in_progress', 'admitted'];

/** The clinical rules shared by create and edit. Returns the problem, or null when the record is valid. */
function validateRecord(body: any): string | null {
  if (!body.entryPoint) return 'Patient and entry point are required';
  if (body.consentGiven !== true) return 'Consent for HTS counselling must be documented';
  const testingStatus = body.testingStatus || 'not_started';
  const result = body.result || 'pending';
  if (['testing', 'completed'].includes(testingStatus) && body.testingConsentGiven !== true) {
    return 'Separate consent for HIV testing is required before testing begins';
  }
  if (result !== 'pending' && testingStatus !== 'completed') return 'A test result can only be recorded when testing is completed';
  if (testingStatus === 'completed' && result === 'pending') return 'A completed test must have a recorded result';
  if (testingStatus === 'declined' && result !== 'pending') return 'A declined test cannot have a test result';
  if (!allowedResults.includes(result)) return 'Invalid HIV test result';
  if (!allowedStatuses.includes(testingStatus)) return 'Invalid testing status';
  if (body.linkageStatus && !allowedLinkage.includes(body.linkageStatus)) return 'Invalid linkage status';
  if (body.newlyIdentifiedPositive && (testingStatus !== 'completed' || !body.resultConfirmed || result !== 'positive' || body.previouslyKnownPositive)) {
    return 'Newly identified positive requires a confirmed positive result and no previously known positive status';
  }
  if (body.previouslyKnownPositive && body.newlyIdentifiedPositive) return 'A previously known positive cannot also be a newly identified positive';
  return null;
}

/** The editable columns of a record (patient and attendance never change). */
function recordFields(body: any) {
  return {
    testedAt: body.testedAt ? new Date(body.testedAt) : new Date(),
    entryPoint: String(body.entryPoint),
    testingApproach: body.testingApproach || null,
    consentGiven: true,
    testingConsentGiven: body.testingConsentGiven === true,
    consentRecordedAt: body.consentRecordedAt ? new Date(body.consentRecordedAt) : new Date(),
    counsellingPreTest: Boolean(body.counsellingPreTest),
    counsellingPostTest: Boolean(body.counsellingPostTest),
    testingStatus: body.testingStatus || 'not_started',
    result: body.result || 'pending',
    resultConfirmed: Boolean(body.resultConfirmed),
    testAlgorithm: body.testAlgorithm || null,
    testKit: body.testKit || null,
    firstTimeTester: typeof body.firstTimeTester === 'boolean' ? body.firstTimeTester : null,
    previousTesting: body.previousTesting || null,
    previouslyKnownPositive: Boolean(body.previouslyKnownPositive),
    newlyIdentifiedPositive: Boolean(body.newlyIdentifiedPositive),
    indexTesting: Boolean(body.indexTesting),
    stiRelated: Boolean(body.stiRelated),
    keyPopulationCategory: body.keyPopulationCategory || null,
    linkageStatus: body.linkageStatus || 'not_assessed',
    linkedToCareAt: body.linkedToCareAt ? new Date(body.linkedToCareAt) : null,
    referralFacility: body.referralFacility || null,
    referralOutcome: body.referralOutcome || null,
    notes: body.notes || null,
  };
}

// Audit entries never carry the patient, the result or the notes: the record is restricted.
const auditMetadata = (source: string) => ({
  source,
  restrictedClinicalRecord: true,
  patientAndAttendanceReferencesOmitted: true,
  testResultAndStatusOmitted: true,
  counsellingAndReferralDetailsOmitted: true,
  freeTextNotesOmitted: true,
});

export class HIVTestingController extends BaseController {
  constructor(private prisma: PrismaClient) { super(); }

  listForPatient = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const records = await this.prisma.hIVTestingRecord.findMany({
      where: { patientId: req.params.patientId },
      orderBy: { testedAt: 'desc' },
      take: 100,
      include: { Attendance: { select: { status: true } } },
    });
    // The screen shows Edit / Delete only where the attendance is still pending.
    const shaped = records.map(({ Attendance, ...record }: any) => ({
      ...record,
      attendanceStatus: Attendance?.status ?? null,
      editable: EDITABLE_ATTENDANCE_STATUSES.includes(String(Attendance?.status)),
    }));
    return this.ok(res, shaped, 'HIV testing history retrieved');
  });

  create = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const body = req.body || {};
    if (!req.user?.id) return this.unauthorized(res, 'Authenticated counsellor information is required');
    const counsellorId = req.user.id;
    if (!body.patientId) return this.badRequest(res, 'Patient and entry point are required');
    const invalid = validateRecord(body);
    if (invalid) return this.badRequest(res, invalid);
    const patient = await this.prisma.patient.findUnique({ where: { id: body.patientId }, select: { id: true } });
    if (!patient) return this.badRequest(res, 'Patient not found');
    if (body.attendanceId) {
      const attendance = await this.prisma.attendance.findFirst({
        where: { id: body.attendanceId, patientId: body.patientId }, select: { id: true },
      });
      if (!attendance) return this.badRequest(res, 'Attendance does not belong to this patient');
    }
    const record = await this.prisma.$transaction(async (tx) => {
      const created = await tx.hIVTestingRecord.create({
        data: {
          Patient: { connect: { id: body.patientId } },
          ...(body.attendanceId ? { Attendance: { connect: { id: body.attendanceId } } } : {}),
          ...recordFields(body),
          Counsellor: { connect: { id: counsellorId } },
        },
      });
      await appendAuditLogWithinTransaction(tx, {
        entityType: 'HIVTestingRecord', entityId: created.id, action: 'CREATE', performedById: counsellorId,
        metadata: auditMetadata('hiv_testing.record.create'),
      });
      return created;
    });
    return this.created(res, record, 'HIV testing record saved');
  });

  /** Loads the record and refuses unless its attendance is still pending. Returns the record, or null after replying. */
  private async editableRecord(id: string, res: Response) {
    const existing = await this.prisma.hIVTestingRecord.findUnique({
      where: { id }, select: { id: true, Attendance: { select: { status: true } } },
    });
    if (!existing) { this.notFound(res, 'HIV testing record not found'); return null; }
    const status = existing.Attendance?.status;
    if (!EDITABLE_ATTENDANCE_STATUSES.includes(String(status))) {
      res.status(409).json({
        success: false,
        message: status
          ? `This HTS record is locked because the attendance is ${String(status).replace(/_/g, ' ')}. Records can be edited or deleted only while the attendance is open.`
          : 'This HTS record is not linked to an open attendance, so it cannot be edited or deleted.',
      });
      return null;
    }
    return existing;
  }

  update = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!req.user?.id) return this.unauthorized(res, 'Authenticated user information is required');
    const body = req.body || {};
    const invalid = validateRecord(body);
    if (invalid) return this.badRequest(res, invalid);
    if (!(await this.editableRecord(req.params.id, res))) return;
    const record = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.hIVTestingRecord.update({ where: { id: req.params.id }, data: recordFields(body) });
      await appendAuditLogWithinTransaction(tx, {
        entityType: 'HIVTestingRecord', entityId: updated.id, action: 'UPDATE', performedById: req.user!.id!,
        metadata: auditMetadata('hiv_testing.record.update'),
      });
      return updated;
    });
    return this.ok(res, record, 'HIV testing record updated');
  });

  remove = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!req.user?.id) return this.unauthorized(res, 'Authenticated user information is required');
    if (!(await this.editableRecord(req.params.id, res))) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.hIVTestingRecord.delete({ where: { id: req.params.id } });
      await appendAuditLogWithinTransaction(tx, {
        entityType: 'HIVTestingRecord', entityId: req.params.id, action: 'DELETE', performedById: req.user!.id!,
        metadata: auditMetadata('hiv_testing.record.delete'),
      });
    });
    return this.ok(res, null, 'HIV testing record deleted');
  });

  monthlyReport = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const start = new Date(String(req.query.startDate || ''));
    const end = new Date(String(req.query.endDate || ''));
    if (!req.query.startDate || !req.query.endDate || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return this.badRequest(res, 'Valid startDate and endDate are required');
    }
    end.setHours(23, 59, 59, 999);
    const records = await this.prisma.hIVTestingRecord.findMany({
      where: { testedAt: { gte: start, lte: end }, testingStatus: 'completed' },
      include: { Patient: { select: { gender: true, dateOfBirth: true } } },
      orderBy: { testedAt: 'asc' },
    });
    const ageBand = (dob: Date, at: Date) => {
      let months = (at.getFullYear() - dob.getFullYear()) * 12 + at.getMonth() - dob.getMonth();
      if (at.getDate() < dob.getDate()) months--;
      const years = Math.max(0, Math.floor(months / 12));
      if (years < 5) return '0-4';
      if (years < 10) return '5-9';
      if (years < 15) return '10-14';
      if (years < 20) return '15-19';
      if (years < 25) return '20-24';
      if (years < 30) return '25-29';
      if (years < 35) return '30-34';
      if (years < 40) return '35-39';
      if (years < 45) return '40-44';
      if (years < 50) return '45-49';
      return '50+';
    };
    const rows: Record<string, any> = {};
    for (const record of records) {
      if (!record.Patient?.dateOfBirth) continue;
      const band = ageBand(record.Patient.dateOfBirth, record.testedAt);
      const key = band + ':' + record.Patient.gender;
      rows[key] ||= { ageGroup: band, gender: record.Patient.gender, tested: 0, positive: 0, previouslyKnownPositive: 0, newlyIdentifiedPositive: 0, linkedToCare: 0 };
      rows[key].tested++;
      if (record.result === 'positive' && record.resultConfirmed) rows[key].positive++;
      if (record.previouslyKnownPositive) rows[key].previouslyKnownPositive++;
      if (record.newlyIdentifiedPositive) rows[key].newlyIdentifiedPositive++;
      if (record.linkageStatus === 'linked') rows[key].linkedToCare++;
    }
    const countBy = (pick: (record: any) => string) => {
      const counts: Record<string, number> = {};
      for (const record of records) {
        const key = pick(record) || 'Not recorded';
        counts[key] = (counts[key] || 0) + 1;
      }
      return counts;
    };
    const confirmedPositive = records.filter(record => record.result === 'positive' && record.resultConfirmed);
    return this.ok(res, {
      period: { startDate: start, endDate: end },
      totals: {
        completedTests: records.length,
        confirmedPositive: confirmedPositive.length,
        previouslyKnownPositive: records.filter(record => record.previouslyKnownPositive).length,
        newlyIdentifiedPositive: records.filter(record => record.newlyIdentifiedPositive).length,
        linkedToCare: records.filter(record => record.linkageStatus === 'linked').length,
        indexTesting: records.filter(record => record.indexTesting).length,
        stiRelated: records.filter(record => record.stiRelated).length,
      },
      rows: Object.values(rows),
      entryPoints: countBy(record => record.entryPoint),
      linkageOutcomes: countBy(record => record.linkageStatus),
      keyPopulationCategories: countBy(record => record.keyPopulationCategory || 'Not recorded'),
    }, 'HIV testing report generated');
  });
}
