import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const BATCH = 500;
const arg = (name: string) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;

async function byIdBatches<T>(ids: string[], query: (batch: string[]) => Promise<T[]>): Promise<T[]> {
  const unique = [...new Set(ids)];
  const rows: T[] = [];
  for (let i = 0; i < unique.length; i += BATCH) {
    rows.push(...await query(unique.slice(i, i + BATCH)));
    if (i === 0 || i + BATCH >= unique.length || (i / BATCH) % 20 === 0) {
      console.log(`  checked ${Math.min(i + BATCH, unique.length)}/${unique.length} IDs`);
    }
  }
  return rows;
}

async function main() {
  const runKey = arg('run-key');
  const database = process.env.LEGACY_SQLSERVER_DATABASE;
  if (!runKey || !database) throw new Error('Use --run-key=<completed archive run> and set LEGACY_SQLSERVER_DATABASE.');
  const archiveRun = await prisma.legacyArchiveRun.findUnique({
    where: { sourceSystem_sourceDatabase_runKey: { sourceSystem: 'sqlserver', sourceDatabase: database, runKey } },
    select: { id: true, status: true },
  });
  if (!archiveRun || archiveRun.status !== 'completed') throw new Error(`Completed archive not found: ${database} / ${runKey}`);

  const maps = await prisma.legacyEntityMap.findMany({
    where: { sourceSystem: 'hospitalbooks', runKey },
    select: { sourceTable: true, sourceKey: true, targetModel: true, targetId: true },
    orderBy: [{ targetModel: 'asc' }, { sourceTable: 'asc' }, { sourceKey: 'asc' }],
  });
  const byModel = new Map<string, typeof maps>();
  for (const map of maps) {
    const rows = byModel.get(map.targetModel);
    if (rows) rows.push(map); else byModel.set(map.targetModel, [map]);
  }
  const ids = (model: string) => [...new Set((byModel.get(model) ?? []).map(row => row.targetId))];
  const legacyImportUser = await prisma.user.findUnique({ where: { username: 'legacy-import' }, select: { id: true } });
  const mapped = {
    // The controlled fallback actor is intentionally not a HospitalBooks username crosswalk.
    users: new Set([...ids('User'), ...(legacyImportUser ? [legacyImportUser.id] : [])]),
    patients: new Set(ids('Patient')),
    attendances: new Set(ids('Attendance')),
    admissions: new Set(ids('Admission')),
    diagnoses: new Set([...ids('Diagnosis'), ...ids('DiagnosisExisting')]),
  };

  console.log(`Loaded ${maps.length} crosswalks; checking parent/child links in batches of ${BATCH}...`);
  const attendanceRows = await byIdBatches(ids('Attendance'), batch => prisma.attendance.findMany({
    where: { id: { in: batch } }, select: { id: true, patientId: true, counterClientId: true },
  }));
  const admissionRows = await byIdBatches(ids('Admission'), batch => prisma.admission.findMany({
    where: { id: { in: batch } }, select: { id: true, attendanceId: true },
  }));
  const diagnosisRows = await byIdBatches(ids('AttendanceDiagnosis'), batch => prisma.attendanceDiagnosis.findMany({
    where: { id: { in: batch } }, select: { id: true, attendanceId: true, diagnosisId: true },
  }));
  const vitalRows = await byIdBatches(ids('Vitals'), batch => prisma.vitals.findMany({
    where: { id: { in: batch } }, select: { id: true, attendanceId: true, patientId: true, recordedById: true },
  }));
  const labRows = await byIdBatches(ids('LabTest'), batch => prisma.labTest.findMany({
    where: { id: { in: batch } }, select: { id: true, attendanceId: true, createdById: true },
  }));
  const medicationRows = await byIdBatches(ids('Medication'), batch => prisma.medication.findMany({
    where: { id: { in: batch } }, select: { id: true, attendanceId: true, prescribedById: true },
  }));
  const noteRows = await byIdBatches(ids('NursingNote'), batch => prisma.nursingNote.findMany({
    where: { id: { in: batch } }, select: { id: true, patientId: true, attendanceId: true, admissionId: true, createdById: true },
  }));
  const aliasRows = await byIdBatches(ids('AttendanceNotes'), batch => prisma.attendance.findMany({
    where: { id: { in: batch } }, select: { id: true },
  }));

  const totals: Record<string, number> = {
    attendanceRowsChecked: attendanceRows.length,
    attendanceWithoutPatientOrCounterClient: 0,
    attendancePatientNotInImportedPatientCrosswalk: 0,
    admissionsChecked: admissionRows.length,
    admissionAttendanceNotInImportedAttendanceCrosswalk: 0,
    attendanceDiagnosesChecked: diagnosisRows.length,
    diagnosisAttendanceNotInImportedAttendanceCrosswalk: 0,
    diagnosisNotInImportedDiagnosisCrosswalk: 0,
    vitalsChecked: vitalRows.length,
    vitalsAttendanceNotInImportedAttendanceCrosswalk: 0,
    vitalsPatientNotInImportedPatientCrosswalk: 0,
    vitalsRecorderNotInImportedUserCrosswalk: 0,
    labTestsChecked: labRows.length,
    labAttendanceNotInImportedAttendanceCrosswalk: 0,
    labCreatorNotInImportedUserCrosswalk: 0,
    medicationsChecked: medicationRows.length,
    medicationAttendanceNotInImportedAttendanceCrosswalk: 0,
    medicationPrescriberNotInImportedUserCrosswalk: 0,
    nursingNotesChecked: noteRows.length,
    nursingNotePatientNotInImportedPatientCrosswalk: 0,
    nursingNoteAttendanceNotInImportedAttendanceCrosswalk: 0,
    nursingNoteAdmissionNotInImportedAdmissionCrosswalk: 0,
    nursingNoteCreatorNotInImportedUserCrosswalk: 0,
    attendanceNotesAliasMappings: ids('AttendanceNotes').length,
    attendanceNotesTargetFound: aliasRows.length,
    attendanceNotesTargetMissing: ids('AttendanceNotes').length - aliasRows.length,
  };
  const issues: Array<Record<string, unknown>> = [];
  const add = (kind: string, id: string, field: string, value: string | null) => issues.push({ kind, targetId: id, field, referencedId: value });

  for (const row of attendanceRows) {
    if (!row.patientId && !row.counterClientId) { totals.attendanceWithoutPatientOrCounterClient++; add('Attendance', row.id, 'patientId/counterClientId', null); }
    if (row.patientId && !mapped.patients.has(row.patientId)) { totals.attendancePatientNotInImportedPatientCrosswalk++; add('Attendance', row.id, 'patientId', row.patientId); }
  }
  for (const row of admissionRows) if (!mapped.attendances.has(row.attendanceId)) {
    totals.admissionAttendanceNotInImportedAttendanceCrosswalk++; add('Admission', row.id, 'attendanceId', row.attendanceId);
  }
  for (const row of diagnosisRows) {
    if (!mapped.attendances.has(row.attendanceId)) { totals.diagnosisAttendanceNotInImportedAttendanceCrosswalk++; add('AttendanceDiagnosis', row.id, 'attendanceId', row.attendanceId); }
    if (!mapped.diagnoses.has(row.diagnosisId)) { totals.diagnosisNotInImportedDiagnosisCrosswalk++; add('AttendanceDiagnosis', row.id, 'diagnosisId', row.diagnosisId); }
  }
  for (const row of vitalRows) {
    if (!mapped.attendances.has(row.attendanceId)) { totals.vitalsAttendanceNotInImportedAttendanceCrosswalk++; add('Vitals', row.id, 'attendanceId', row.attendanceId); }
    if (!mapped.patients.has(row.patientId)) { totals.vitalsPatientNotInImportedPatientCrosswalk++; add('Vitals', row.id, 'patientId', row.patientId); }
    if (!mapped.users.has(row.recordedById)) { totals.vitalsRecorderNotInImportedUserCrosswalk++; add('Vitals', row.id, 'recordedById', row.recordedById); }
  }
  for (const row of labRows) {
    if (!mapped.attendances.has(row.attendanceId)) { totals.labAttendanceNotInImportedAttendanceCrosswalk++; add('LabTest', row.id, 'attendanceId', row.attendanceId); }
    if (!mapped.users.has(row.createdById)) { totals.labCreatorNotInImportedUserCrosswalk++; add('LabTest', row.id, 'createdById', row.createdById); }
  }
  for (const row of medicationRows) {
    if (!mapped.attendances.has(row.attendanceId)) { totals.medicationAttendanceNotInImportedAttendanceCrosswalk++; add('Medication', row.id, 'attendanceId', row.attendanceId); }
    if (!mapped.users.has(row.prescribedById)) { totals.medicationPrescriberNotInImportedUserCrosswalk++; add('Medication', row.id, 'prescribedById', row.prescribedById); }
  }
  for (const row of noteRows) {
    if (!mapped.patients.has(row.patientId)) { totals.nursingNotePatientNotInImportedPatientCrosswalk++; add('NursingNote', row.id, 'patientId', row.patientId); }
    if (row.attendanceId && !mapped.attendances.has(row.attendanceId)) { totals.nursingNoteAttendanceNotInImportedAttendanceCrosswalk++; add('NursingNote', row.id, 'attendanceId', row.attendanceId); }
    if (row.admissionId && !mapped.admissions.has(row.admissionId)) { totals.nursingNoteAdmissionNotInImportedAdmissionCrosswalk++; add('NursingNote', row.id, 'admissionId', row.admissionId); }
    if (!mapped.users.has(row.createdById)) { totals.nursingNoteCreatorNotInImportedUserCrosswalk++; add('NursingNote', row.id, 'createdById', row.createdById); }
  }

  const report = {
    runKey, sourceDatabase: database, generatedAt: new Date().toISOString(), readOnly: true,
    scope: 'Checks parent/child relationships for mapped attendances, admissions, diagnoses, vitals, lab tests, medications and nursing notes. It verifies imported-parent crosswalk membership; it does not modify operational records.',
    mappingCounts: Object.fromEntries([...byModel.entries()].map(([model, rows]) => [model, rows.length])),
    totals, issueCount: issues.length, issues,
    notes: [
      'AttendanceNotes mappings are aliases to Attendance target IDs; they are checked as attendance targets, not as a separate Prisma model.',
      'A parent absent from the selected run crosswalk is reported for review, not automatically declared orphaned; it may be a pre-existing Veridian record.',
      'Stock-item, lab-template and catalogue relationships are outside this report and require separate catalogue/stock reconciliation.',
    ],
  };
  const outDir = path.resolve(process.cwd(), 'reports', 'legacy-cutover');
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, `clinical-relationships-${runKey}.json`);
  await writeFile(outFile, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ report: outFile, ...report }, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
