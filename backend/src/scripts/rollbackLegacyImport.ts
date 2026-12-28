import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { assertApplyAllowed } from '../migration/hospitalbooks/targetGuard';
import { CUTOVER_PHASE_ORDER } from '../migration/hospitalbooks/cutoverPhases';

/**
 * Undo a cutover import phase, using legacy_entity_map to find exactly what that phase created.
 * Meant for rehearsals: import, check, roll back, fix, import again.
 *
 *   npm run legacy:cutover-rollback -- --phase=attendances                      (dry run: counts only)
 *   npm run legacy:cutover-rollback -- --phase=attendances --apply --confirm-target=<database name>
 *
 * Phases that depend on others must be rolled back first (admissions, then attendances and wards, then patients). Records that staff created
 * in Veridian by hand are never touched: only rows listed in legacy_entity_map are removed, and a patient is
 * kept (and reported) if it has any visit that was not imported.
 */

const prisma = new PrismaClient();
const argValue = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const BATCH = 500;

// Phases and what must already be rolled back before each one can be.
const PHASES: Record<string, { sourceTables: string[]; blockedBy: string[] }> = {
  users: { sourceTables: ['App_Menu_Users'], blockedBy: ['patients', 'wards', 'attendances', 'admissions', 'diagnoses', 'vitals', 'glucose-labs', 'services', 'notes', 'prescriptions'] },
  patients: { sourceTables: ['Patients'], blockedBy: ['attendances', 'admissions', 'diagnoses', 'vitals', 'glucose-labs', 'services', 'notes', 'prescriptions'] },
  wards: { sourceTables: ['wards', 'WardBedsTable'], blockedBy: ['admissions'] },
  attendances: { sourceTables: ['Attendance'], blockedBy: ['admissions', 'diagnoses', 'vitals', 'glucose-labs', 'services', 'notes', 'prescriptions'] },
  notes: { sourceTables: ['attendance_nurse_notes', 'attendance_symptoms_notes', 'attendance_diagnosis_notes', 'MedicalNotesTable'], blockedBy: [] },
  prescriptions: { sourceTables: ['attendance_product_requests'], blockedBy: [] },
  vitals: { sourceTables: ['attendance_vital_dates'], blockedBy: [] },
  'glucose-labs': { sourceTables: ['attendance_vital_signs'], blockedBy: [] },
  services: { sourceTables: ['Attendance_Service'], blockedBy: [] },
  diagnoses: { sourceTables: ['Attendance_Diagnosis', 'Diagnosis_List'], blockedBy: [] },
  admissions: { sourceTables: ['Admissions'], blockedBy: ['notes'] },
};

// Every import phase must have a rollback handler, and rollback must not
// expose a phase that the import orchestrator cannot run.
const missingRollbackPhases = CUTOVER_PHASE_ORDER.filter(phase => !PHASES[phase]);
const unregisteredRollbackPhases = Object.keys(PHASES).filter(
  phase => !CUTOVER_PHASE_ORDER.includes(phase as (typeof CUTOVER_PHASE_ORDER)[number]),
);
if (missingRollbackPhases.length || unregisteredRollbackPhases.length) {
  throw new Error(
    `HospitalBooks rollback phase registry mismatch. Missing handlers: ${missingRollbackPhases.join(', ') || 'none'}; unregistered handlers: ${unregisteredRollbackPhases.join(', ') || 'none'}.`,
  );
}

const mappedCount = (sourceTables: string[]) => prisma.legacyEntityMap.count({ where: { sourceSystem: 'hospitalbooks', sourceTable: { in: sourceTables } } });
const chunks = <T,>(list: T[]) => Array.from({ length: Math.ceil(list.length / BATCH) }, (_, i) => list.slice(i * BATCH, (i + 1) * BATCH));

async function rollbackAdmissions(apply: boolean) {
  const maps = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'Admissions' }, select: { id: true, targetId: true } });
  console.log(`${maps.length} imported admissions found.`);
  if (!maps.length || !apply) { if (!apply) console.log(`Dry run: would remove ${maps.length} admissions and clear their ward and bed on the visits.`); return; }
  const bedMaps = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'WardBedsTable' }, select: { targetId: true } });
  let removed = 0;
  for (const chunk of chunks(maps)) {
    const admissions = await prisma.admission.findMany({ where: { id: { in: chunk.map(m => m.targetId) } }, select: { id: true, attendanceId: true } });
    await prisma.$transaction([
      prisma.attendance.updateMany({ where: { id: { in: admissions.map(a => a.attendanceId) } }, data: { wardId: null, bedId: null } }),
      prisma.admission.deleteMany({ where: { id: { in: admissions.map(a => a.id) } } }),
      prisma.legacyEntityMap.deleteMany({ where: { id: { in: chunk.map(m => m.id) } } }),
    ]);
    removed += chunk.length;
    console.log(`Removed ${removed} / ${maps.length}`);
  }
  // Free the beds that the import occupied and recount each ward.
  const bedIds = bedMaps.map(b => b.targetId);
  if (bedIds.length) {
    await prisma.bed.updateMany({ where: { id: { in: bedIds }, Attendance: { none: {} } }, data: { isOccupied: false } });
    const wardIds = (await prisma.bed.findMany({ where: { id: { in: bedIds } }, select: { wardId: true }, distinct: ['wardId'] })).map(b => b.wardId);
    for (const wardId of wardIds) await prisma.ward.update({ where: { id: wardId }, data: { occupiedBeds: await prisma.bed.count({ where: { wardId, isOccupied: true } }) } });
  }
  console.log(`Rolled back ${removed} admissions.`);
}


async function rollbackGlucoseLabs(apply: boolean) {
  const maps = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'attendance_vital_signs', targetModel: 'LabTest' }, select: { id: true, targetId: true } });
  console.log(`${maps.length} imported glucose lab results found.`);
  if (!apply) { console.log('Dry run: nothing removed.'); return; }
  for (const chunk of chunks(maps)) await prisma.$transaction([
    prisma.labTest.deleteMany({ where: { id: { in: chunk.map(m => m.targetId) } } }),
    prisma.legacyEntityMap.deleteMany({ where: { id: { in: chunk.map(m => m.id) } } }),
  ]);
  console.log(`Rolled back ${maps.length} glucose lab results.`);
}

async function rollbackServices(apply: boolean) {
  const maps = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'Attendance_Service', targetModel: 'LabTest' }, select: { id: true, targetId: true } });
  console.log(`${maps.length} imported lab service lines found.`);
  if (!apply) { console.log('Dry run: nothing removed.'); return; }
  for (const chunk of chunks(maps)) await prisma.$transaction([
    prisma.labTest.deleteMany({ where: { id: { in: chunk.map(m => m.targetId) } } }),
    prisma.legacyEntityMap.deleteMany({ where: { id: { in: chunk.map(m => m.id) } } }),
  ]);
  console.log(`Rolled back ${maps.length} lab service lines.`);
}

async function rollbackVitals(apply: boolean) {
  const maps = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'attendance_vital_dates' }, select: { id: true, targetId: true } });
  console.log(`${maps.length} imported vital readings found.`);
  if (!apply) { console.log('Dry run: nothing removed.'); return; }
  let removed = 0;
  for (const chunk of chunks(maps)) {
    await prisma.$transaction([
      prisma.vitals.deleteMany({ where: { id: { in: chunk.map(m => m.targetId) } } }),
      prisma.legacyEntityMap.deleteMany({ where: { id: { in: chunk.map(m => m.id) } } }),
    ]);
    removed += chunk.length;
    if (removed % 10000 < BATCH || removed === maps.length) console.log(`Removed ${removed} / ${maps.length}`);
  }
  console.log(`Rolled back ${removed} vital readings.`);
}

async function rollbackPrescriptions(apply: boolean) {
  const maps = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'attendance_product_requests' }, select: { id: true, targetId: true } });
  console.log(`${maps.length} imported prescriptions found.`);
  if (!apply) { console.log('Dry run: nothing removed.'); return; }
  let removed = 0;
  for (const chunk of chunks(maps)) {
    await prisma.$transaction([
      prisma.medication.deleteMany({ where: { id: { in: chunk.map(m => m.targetId) } } }),
      prisma.legacyEntityMap.deleteMany({ where: { id: { in: chunk.map(m => m.id) } } }),
    ]);
    removed += chunk.length;
    if (removed % 10000 < BATCH || removed === maps.length) console.log(`Removed ${removed} / ${maps.length}`);
  }
  console.log(`Rolled back ${removed} prescriptions.`);
}

async function rollbackNotes(apply: boolean) {
  const tables = ['attendance_nurse_notes', 'attendance_symptoms_notes', 'attendance_diagnosis_notes', 'MedicalNotesTable'];
  const maps = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable: { in: tables } }, select: { id: true, targetId: true, targetModel: true } });
  const nursing = maps.filter(m => m.targetModel === 'NursingNote');
  const visitIds = [...new Set(maps.filter(m => m.targetModel === 'AttendanceNotes').map(m => m.targetId))];
  console.log(`${nursing.length} imported nursing notes and notes on ${visitIds.length} visits found.`);
  if (!apply) { console.log('Dry run: nothing removed.'); return; }
  for (const chunk of chunks(nursing)) {
    await prisma.$transaction([
      prisma.nursingNote.deleteMany({ where: { id: { in: chunk.map(m => m.targetId) } } }),
      prisma.legacyEntityMap.deleteMany({ where: { id: { in: chunk.map(m => m.id) } } }),
    ]);
  }
  // Put each visit back as imported: note fields empty, general notes back to the original legacy remarks.
  for (const chunk of chunks(visitIds)) {
    const rows = await prisma.attendance.findMany({ where: { id: { in: chunk } }, select: { id: true, clinicalNotes: true } });
    await prisma.$transaction(rows.map(r => prisma.attendance.update({
      where: { id: r.id },
      data: { complaints: null, historyPresentingComplaint: null, physicalExamination: null, assessment: null, treatmentPlan: null, medicalNotes: ((r.clinicalNotes as any)?.legacy?.sourceRow?.Remarks ?? null) as string | null },
    })));
  }
  const visitMapIds = maps.filter(m => m.targetModel === 'AttendanceNotes').map(m => m.id);
  for (const chunk of chunks(visitMapIds)) await prisma.legacyEntityMap.deleteMany({ where: { id: { in: chunk } } });
  console.log(`Rolled back ${nursing.length} nursing notes and notes on ${visitIds.length} visits.`);
}

async function rollbackDiagnoses(apply: boolean) {
  const rowMaps = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'Attendance_Diagnosis' }, select: { id: true, targetId: true } });
  const catalogMaps = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'Diagnosis_List' }, select: { id: true, targetId: true, targetModel: true } });
  console.log(`${rowMaps.length} imported visit diagnoses and ${catalogMaps.length} catalogue links found.`);
  if (!apply) { console.log('Dry run: nothing removed.'); return; }
  let removed = 0;
  for (const chunk of chunks(rowMaps)) {
    await prisma.$transaction([
      prisma.attendanceDiagnosis.deleteMany({ where: { id: { in: chunk.map(m => m.targetId) } } }),
      prisma.legacyEntityMap.deleteMany({ where: { id: { in: chunk.map(m => m.id) } } }),
    ]);
    removed += chunk.length;
    console.log(`Removed ${removed} / ${rowMaps.length}`);
  }
  // Only catalogue entries this import created, and only if nothing else uses them.
  const created = catalogMaps.filter(m => m.targetModel === 'Diagnosis').map(m => m.targetId);
  const stillUsed = new Set((await prisma.attendanceDiagnosis.findMany({ where: { diagnosisId: { in: created } }, select: { diagnosisId: true }, distinct: ['diagnosisId'] })).map(d => d.diagnosisId));
  const deletable = created.filter(id => !stillUsed.has(id));
  await prisma.$transaction([
    prisma.diagnosis.deleteMany({ where: { id: { in: deletable } } }),
    prisma.legacyEntityMap.deleteMany({ where: { id: { in: catalogMaps.filter(m => m.targetModel !== 'Diagnosis' || !stillUsed.has(m.targetId)).map(m => m.id) } } }),
  ]);
  console.log(`Rolled back ${removed} visit diagnoses and ${deletable.length} added catalogue entries.`);
}

async function rollbackWards(apply: boolean) {
  const maps = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable: { in: ['wards', 'WardBedsTable'] } }, select: { id: true, targetId: true, targetModel: true } });
  const wardIds = maps.filter(m => m.targetModel === 'Ward').map(m => m.targetId);
  const bedIds = maps.filter(m => m.targetModel === 'Bed').map(m => m.targetId);
  const inUse = new Set((await prisma.attendance.findMany({ where: { OR: [{ wardId: { in: wardIds } }, { bedId: { in: bedIds } }] }, select: { wardId: true } })).map(a => a.wardId));
  const keepWards = wardIds.filter(id => inUse.has(id));
  const removeWards = wardIds.filter(id => !inUse.has(id));
  console.log(`${wardIds.length} imported wards, ${bedIds.length} imported beds (${maps.filter(m => m.targetModel.endsWith('Existing')).length} reused existing ones are only unlinked, never deleted).`);
  if (keepWards.length) console.log(`${keepWards.length} ward(s) kept because visits still use them.`);
  if (!apply) { console.log(`Dry run: would remove ${removeWards.length} wards and their imported beds.`); return; }
  const keepIds = new Set(keepWards);
  await prisma.$transaction([
    prisma.bed.deleteMany({ where: { id: { in: bedIds }, wardId: { notIn: [...keepIds] } } }),
    prisma.ward.deleteMany({ where: { id: { in: removeWards } } }),
    prisma.legacyEntityMap.deleteMany({ where: { id: { in: maps.filter(m => !(m.targetModel === 'Ward' && keepIds.has(m.targetId))).map(m => m.id) } } }),
  ]);
  console.log(`Rolled back ${removeWards.length} wards.`);
}

async function rollbackPatientsOrAttendances(phase: 'patients' | 'attendances', sourceTable: string, apply: boolean) {
  const maps = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable }, select: { id: true, targetId: true } });
  console.log(`${maps.length} imported ${phase} found.`);
  if (!maps.length) return;
  let removed = 0;
  let kept = 0;
  for (const chunk of chunks(maps)) {
    let ids = chunk.map(m => m.targetId);
    if (phase === 'patients') {
      // Keep any patient that now has a visit we did not import.
      const withVisits = await prisma.attendance.findMany({ where: { patientId: { in: ids } }, select: { patientId: true }, distinct: ['patientId'] });
      const blocked = new Set(withVisits.map(v => v.patientId));
      kept += blocked.size;
      ids = ids.filter(id => !blocked.has(id));
    }
    if (!apply) { removed += ids.length; continue; }
    const mapIds = chunk.filter(m => ids.includes(m.targetId)).map(m => m.id);
    await prisma.$transaction([
      phase === 'patients' ? prisma.patient.deleteMany({ where: { id: { in: ids } } }) : prisma.attendance.deleteMany({ where: { id: { in: ids } } }),
      prisma.legacyEntityMap.deleteMany({ where: { id: { in: mapIds } } }),
    ]);
    removed += ids.length;
    console.log(`Removed ${removed} / ${maps.length}`);
  }
  console.log(apply ? `Rolled back ${removed} ${phase}.` : `Dry run: would remove ${removed} ${phase}.`);
  if (kept) console.log(`${kept} patient(s) were kept because they have visits that were not imported.`);
}


async function rollbackUsers(apply: boolean) {
  const maps = await prisma.legacyEntityMap.findMany({
    where: { sourceSystem: 'hospitalbooks', sourceTable: 'App_Menu_Users' },
    select: { id: true, targetId: true, targetModel: true, sourceKey: true },
  });
  const imported = maps.filter(map => map.targetModel === 'User');
  const linked = maps.filter(map => map.targetModel === 'UserExisting');
  console.log(`${imported.length} imported staff accounts and ${linked.length} exact pre-existing accounts linked.`);
  if (!apply) {
    console.log(`Dry run: would remove only ${imported.length} accounts created by this import; existing Veridian accounts are never deleted.`);
    return;
  }
  let removed = 0;
  let retained = 0;
  for (const map of maps) {
    if (map.targetModel === 'UserExisting') {
      await prisma.legacyEntityMap.delete({ where: { id: map.id } });
      continue;
    }
    const user = await prisma.user.findUnique({ where: { id: map.targetId }, select: { id: true } });
    if (!user) {
      await prisma.legacyEntityMap.delete({ where: { id: map.id } });
      continue;
    }
    try {
      await prisma.$transaction(async tx => {
        await tx.user.delete({ where: { id: map.targetId } });
        await tx.legacyEntityMap.delete({ where: { id: map.id } });
      });
      removed++;
    } catch {
      // A user who has acquired dependent operational/audit data is retained rather than force-deleted.
      retained++;
      console.warn(`Retained imported account ${map.sourceKey}: dependent records still reference it.`);
    }
  }
  console.log(`Rolled back ${removed} imported accounts; ${retained} retained because dependent records reference them. Existing accounts were not deleted.`);
}

async function main() {
  const phase = argValue('phase');
  const apply = process.argv.includes('--apply');
  if (!phase || !PHASES[phase]) throw new Error(`Use --phase=<${Object.keys(PHASES).join('|')}>`);
  const target = assertApplyAllowed({ apply, confirmTarget: argValue('confirm-target') });
  console.log(`Rollback: phase ${phase}, target database "${target}", ${apply ? 'APPLY' : 'dry run'}`);

  for (const blocker of PHASES[phase].blockedBy) {
    const remaining = await mappedCount(PHASES[blocker].sourceTables);
    if (remaining > 0) throw new Error(`Roll back phase "${blocker}" first (${remaining} of its records are still imported).`);
  }
  if (phase === 'users') return rollbackUsers(apply);
  if (phase === 'admissions') return rollbackAdmissions(apply);
  if (phase === 'wards') return rollbackWards(apply);
  if (phase === 'diagnoses') return rollbackDiagnoses(apply);
  if (phase === 'vitals') return rollbackVitals(apply);
  if (phase === 'notes') return rollbackNotes(apply);
  if (phase === 'prescriptions') return rollbackPrescriptions(apply);
  if (phase === 'glucose-labs') return rollbackGlucoseLabs(apply);
  if (phase === 'services') return rollbackServices(apply);
  return rollbackPatientsOrAttendances(phase as 'patients' | 'attendances', PHASES[phase].sourceTables[0], apply);
}

main()
  .catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
