import type { PrismaClient } from '@prisma/client';
import { releaseBedForAttendance } from '../modules/bed/bedOccupancy';
import { appendClinicalRecordAudit } from '../modules/encounter/clinicalAudit';

const DETENTION_LIMIT_MS = 24 * 60 * 60 * 1000;

async function getAutomationActorId(prisma: PrismaClient): Promise<string> {
  const actor = await prisma.user.findFirst({
    where: { role: { in: ['admin', 'super_admin'] }, isActive: true },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!actor) throw new Error('No active administrator is available to attribute detention auto-completion');
  return actor.id;
}

/**
 * Complete detention/observation admissions 24 hours after admission.
 *
 * This is deliberately limited to detention_observation admissions whose attendance
 * is still admitted. Formal IPD, converted observations, and manually closed records
 * are not touched. Admission closure, attendance completion, audit and bed release
 * are committed together so a partial close cannot strand or free a bed incorrectly.
 */
export async function runDetentionAutoCompletionJob(prisma: PrismaClient, now = new Date()) {
  const cutoff = new Date(now.getTime() - DETENTION_LIMIT_MS);
  const candidates = await prisma.admission.findMany({
    where: {
      status: 'active',
      dischargeDate: null,
      admissionType: 'detention_observation',
      admissionDate: { lte: cutoff },
      attendance: { is: { status: 'admitted' } },
    },
    select: { id: true, admissionNumber: true, admissionDate: true },
    orderBy: [{ admissionDate: 'asc' }, { id: 'asc' }],
  });

  if (!candidates.length) return { completed: 0, skipped: 0, errors: [] as Array<{ admissionId: string; error: string }> };

  const actorId = await getAutomationActorId(prisma);
  let completed = 0;
  let skipped = 0;
  const errors: Array<{ admissionId: string; error: string }> = [];

  for (const candidate of candidates) {
    try {
      const didComplete = await prisma.$transaction(async (tx) => {
        const admission = await tx.admission.findUnique({
          where: { id: candidate.id },
          include: {
            attendance: { select: { id: true, status: true, bedId: true } },
          },
        });
        if (
          !admission ||
          admission.status !== 'active' ||
          admission.dischargeDate ||
          admission.admissionType !== 'detention_observation' ||
          admission.admissionDate.getTime() > cutoff.getTime() ||
          admission.attendance?.status !== 'admitted'
        ) return false;

        const attendance = admission.attendance;
        const attendanceUpdate = await tx.attendance.updateMany({
          where: { id: attendance.id, status: 'admitted' },
          data: {
            status: 'completed',
            bedId: null,
            autoClosedAt: now,
            updatedById: actorId,
          },
        });
        if (attendanceUpdate.count !== 1) return false;

        const priorNotes = Array.isArray(admission.dailyNotes) ? [...(admission.dailyNotes as any[])] : [];
        const completionNote = {
          id: `detention-auto-completion-${admission.id}-${now.getTime()}`,
          noteType: 'automatic_detention_completion',
          notes: 'Detention/observation automatically completed after 24 hours. No home, transfer or other clinical disposition was inferred.',
          recordedBy: actorId,
          recordedByLabel: 'System automation',
          recordedAt: now.toISOString(),
        };
        const admissionUpdate = await tx.admission.updateMany({
          where: {
            id: admission.id,
            status: 'active',
            dischargeDate: null,
            admissionType: 'detention_observation',
            admissionDate: { lte: cutoff },
          },
          data: {
            dischargeDate: now,
            dailyNotes: [...priorNotes, completionNote],
          },
        });
        if (admissionUpdate.count !== 1) {
          throw new Error('Admission changed during automatic completion; transaction rolled back');
        }

        await releaseBedForAttendance(tx, { id: attendance.id, bedId: attendance.bedId });
        await appendClinicalRecordAudit(
          tx,
          actorId,
          'Admission',
          admission.id,
          'update',
          { admissionType: admission.admissionType, dischargeDate: null },
          { admissionType: admission.admissionType, dischargeDate: now.toISOString() },
          { workflow: 'automatic_detention_completion', trigger: '24_hour_observation_limit' },
        );
        return true;
      });

      if (didComplete) completed++;
      else skipped++;
    } catch (error) {
      errors.push({ admissionId: candidate.id, error: error instanceof Error ? error.message : String(error) });
    }
  }

  console.log(`✅ Detention auto-completion: ${completed} completed, ${skipped} skipped, ${errors.length} errors`);
  return { completed, skipped, errors };
}
