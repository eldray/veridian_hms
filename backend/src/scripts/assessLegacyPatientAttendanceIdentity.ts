import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const DEFAULT_RUN_KEY = 'hospitalbooks-recopy-2026-12-17';
type Row = Record<string, unknown>;

const keyOf = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const get = (row: Row, aliases: string[]): unknown => {
  const keys = new Map(Object.keys(row).map(key => [keyOf(key), key]));
  for (const alias of aliases) {
    const key = keys.get(keyOf(alias));
    if (key && row[key] !== null && row[key] !== undefined && String(row[key]).trim() !== '') return row[key];
  }
  return null;
};
const str = (value: unknown) => value === null || value === undefined || String(value).trim() === '' ? null : String(value).trim();
const date = (value: unknown) => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};
const fieldProfile = (rows: Row[], aliases: string[]) => {
  let populated = 0;
  const distinct = new Set<string>();
  for (const row of rows) {
    const value = str(get(row, aliases));
    if (value !== null) { populated++; distinct.add(value); }
  }
  return { populatedRows: populated, missingRows: rows.length - populated, distinctValues: distinct.size };
};
const actorProfile = (rows: Row[], aliases: string[]) => {
  const counts = new Map<string, number>();
  let missing = 0;
  for (const row of rows) {
    const value = str(get(row, aliases));
    if (!value) missing++;
    else counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return {
    populatedRows: rows.length - missing,
    missingRows: missing,
    distinctActorIds: counts.size,
    actorIdCounts: [...counts.entries()].map(([legacyActorId, rows]) => ({ legacyActorId, rows }))
      .sort((a, b) => b.rows - a.rows || a.legacyActorId.localeCompare(b.legacyActorId)).slice(0, 100),
    actorIdCountsTruncated: counts.size > 100,
  };
};

async function main() {
  const runKey = process.argv.find(value => value.startsWith('--run-key='))?.slice('--run-key='.length) || DEFAULT_RUN_KEY;
  const database = process.env.LEGACY_SQLSERVER_DATABASE;
  if (!database) throw new Error('Missing LEGACY_SQLSERVER_DATABASE');

  const run = await prisma.legacyArchiveRun.findUnique({
    where: { sourceSystem_sourceDatabase_runKey: { sourceSystem: 'sqlserver', sourceDatabase: database, runKey } },
    select: { id: true, runKey: true, status: true, sourceServer: true, sourceDatabase: true, completedAt: true },
  });
  if (!run || run.status !== 'completed') throw new Error('Completed archive run not found: ' + database + ' / ' + runKey);

  const metadata = await prisma.legacyArchiveTable.findMany({
    where: { runId: run.id, sourceSchema: 'dbo', status: 'completed' },
    select: { id: true, sourceTable: true, archivedCount: true },
  });
  const byName = new Map(metadata.map(item => [item.sourceTable, item]));
  const load = async (name: string): Promise<Row[]> => {
    const table = byName.get(name);
    if (!table) throw new Error('Required archived table missing: dbo.' + name);
    const rows = await prisma.legacyArchiveRow.findMany({ where: { tableId: table.id }, select: { payload: true } });
    if (BigInt(rows.length) !== table.archivedCount) throw new Error('Archive row count mismatch: dbo.' + name);
    return rows.map(item => item.payload as Row);
  };

  const [patients, attendances, patientCards, attendanceCards] = await Promise.all([
    load('Patients'), load('Attendance'), load('Patient_Cards'), load('AttendanceCards'),
  ]);

  // Read-only target lookups: only folder numbers and aggregate user counts are retained.
  const targetPatients = await prisma.patient.findMany({ select: { folderNumber: true } });
  const targetFolderNumbers = new Set(targetPatients.map(item => String(item.folderNumber).trim()).filter(Boolean));
  const sourceFolderNumbers = patients.map(row => str(get(row, ['Folder_No', 'FolderNo', 'Folder_Number', 'FolderNumber', 'OPDNo', 'NewOPDID'])));
  const sourceFoldersPresent = sourceFolderNumbers.filter((value): value is string => Boolean(value));
  const sourceFoldersMatched = sourceFoldersPresent.filter(value => targetFolderNumbers.has(value)).length;
  const targetUserCounts = await prisma.user.groupBy({
    by: ['isActive'],
    _count: { _all: true },
  });

  const patientIdAliases = ['Patient_ID', 'PatientId', 'PatientID'];
  const patientIds = new Set(patients.map(row => str(get(row, patientIdAliases))).filter((v): v is string => Boolean(v)));
  const patientCardPatientIds = patientCards.map(row => str(get(row, patientIdAliases)));
  const patientCardPatientIdSet = new Set(patientCardPatientIds.filter((v): v is string => Boolean(v)));
  const patientCardMissingPatient = patientCardPatientIds.filter(value => !value).length;
  const patientCardOrphans = patientCardPatientIds.filter(value => value && !patientIds.has(value)).length;
  const patientCardCounts = new Map<string, number>();
  for (const value of patientCardPatientIds) if (value) patientCardCounts.set(value, (patientCardCounts.get(value) ?? 0) + 1);

  const attendanceById = new Map<string, Row>();
  for (const row of attendances) {
    const id = str(get(row, ['Attendance_ID', 'AttendanceID']));
    if (id) attendanceById.set(id, row);
  }
  let cardPaymentModeDisagreements = 0;
  let cardRowsWithoutMatchingAttendance = 0;
  let cardNumberMissing = 0;
  let cardStartMissing = 0;
  let cardEndMissing = 0;
  let cardEndFuture = 0;
  const attendanceCardNumbers = new Set<string>();
  for (const card of attendanceCards) {
    const attendanceId = str(get(card, ['Attendance_ID', 'AttendanceID']));
    const attendance = attendanceId ? attendanceById.get(attendanceId) : undefined;
    if (!attendance) cardRowsWithoutMatchingAttendance++;
    const cardMode = str(get(card, ['Payment_Mode_ID', 'PaymentModeID']));
    const attendanceMode = attendance ? str(get(attendance, ['payment_mode_id', 'Payment_Mode_ID', 'PaymentModeID'])) : null;
    if (cardMode && attendanceMode && cardMode !== attendanceMode) cardPaymentModeDisagreements++;
    const cardNo = str(get(card, ['Card_No', 'CardNo']));
    if (!cardNo) cardNumberMissing++; else attendanceCardNumbers.add(cardNo);
    if (!date(get(card, ['Start_Dt', 'StartDate', 'Start_Dt']))) cardStartMissing++;
    const end = date(get(card, ['End_Dt', 'EndDate', 'End_Date']));
    if (!end) cardEndMissing++;
    else if (end.getTime() > Date.now()) cardEndFuture++;
  }

  const actorAliases = {
    patientRegistration: ['Create_By', 'Created_By', 'Registered_By', 'Register_By', 'User_ID'],
    attendanceCreation: ['Create_By', 'Created_By', 'CreatedBy', 'User_ID'],
    attendancePhysician: ['physician_id', 'Physician_ID', 'Doctor_ID'],
    patientCardCreation: ['Create_By', 'Created_By', 'User_ID'],
  };
  const sourceActorProfiles = {
    patientRegistration: actorProfile(patients, actorAliases.patientRegistration),
    attendanceCreation: actorProfile(attendances, actorAliases.attendanceCreation),
    attendancePhysician: actorProfile(attendances, actorAliases.attendancePhysician),
    patientCardCreation: actorProfile(patientCards, actorAliases.patientCardCreation),
  };

  const staffCandidates = metadata.filter(item => /(user|staff|employee|physician|doctor|operator|login)/i.test(item.sourceTable));
  const staffTableProfiles = await Promise.all(staffCandidates.map(async table => {
    const sample = await prisma.legacyArchiveRow.findFirst({ where: { tableId: table.id }, select: { payload: true } });
    const row = (sample?.payload ?? {}) as Row;
    return { table: table.sourceTable, rows: Number(table.archivedCount), columns: Object.keys(row) };
  }));

  const cardFieldAliases = {
    patientId: ['Patient_ID', 'PatientId', 'PatientID'],
    cardNumber: ['Card_No', 'CardNo', 'Card_Number'],
    cardId: ['Card_ID', 'CardID'],
    startDate: ['Start_Dt', 'StartDate'],
    endDate: ['End_Dt', 'EndDate'],
    paymentMode: ['Payment_Mode_ID', 'PaymentModeID'],
  };
  const patientCardFields = Object.fromEntries(Object.entries(cardFieldAliases).map(([name, aliases]) => [name, fieldProfile(patientCards, aliases)]));
  const attendanceCardFields = Object.fromEntries(Object.entries(cardFieldAliases).map(([name, aliases]) => [name, fieldProfile(attendanceCards, aliases)]));

  const report = {
    generatedAt: new Date().toISOString(),
    archive: { sourceServer: run.sourceServer, sourceDatabase: run.sourceDatabase, runKey: run.runKey, completedAt: run.completedAt },
    mode: 'read-only archive assessment plus aggregate-only target folder-number and user-count lookup; no writes',
    sourceCounts: { patients: patients.length, attendances: attendances.length, patientCards: patientCards.length, attendanceCards: attendanceCards.length },
    targetReadOnlyCounts: {
      patients: targetPatients.length,
      usersByActiveState: targetUserCounts.map(item => ({ active: item.isActive, count: item._count._all })),
      note: 'Target patient records were compared only by folderNumber; no patient details or user identities were exported.',
    },
    patientIdentity: {
      sourcePatientIdsDistinct: patientIds.size,
      sourceFolderNumbersPresent: sourceFoldersPresent.length,
      sourceFolderNumbersMissing: patients.length - sourceFoldersPresent.length,
      duplicateSourceFolderNumberGroups: [...sourceFoldersPresent.reduce((map, value) => map.set(value, (map.get(value) ?? 0) + 1), new Map<string, number>()).values()].filter(count => count > 1).length,
      exactFolderNumberMatchesInTarget: sourceFoldersMatched,
      sourceFolderNumbersNotFoundInTarget: sourceFoldersPresent.length - sourceFoldersMatched,
      matchingMethod: 'exact trimmed folderNumber equality only; no name, date-of-birth, phone, or fuzzy matching',
    },
    sourceActorProfiles,
    staffLookupCandidates: staffTableProfiles,
    cardHistory: {
      patientCardRows: patientCards.length,
      distinctPatientsWithPatientCardRows: patientCardPatientIdSet.size,
      patientCardRowsMissingPatientId: patientCardMissingPatient,
      patientCardRowsWithUnknownPatientId: patientCardOrphans,
      patientsWithMultiplePatientCardRows: [...patientCardCounts.values()].filter(count => count > 1).length,
      patientCardFields: patientCardFields,
      attendanceCardRows: attendanceCards.length,
      attendanceCardRowsWithoutMatchingAttendance: cardRowsWithoutMatchingAttendance,
      distinctAttendanceCardNumbers: attendanceCardNumbers.size,
      attendanceCardRowsMissingCardNumber: cardNumberMissing,
      attendanceCardRowsMissingStartDate: cardStartMissing,
      attendanceCardRowsMissingEndDate: cardEndMissing,
      attendanceCardRowsWithFutureEndDate: cardEndFuture,
      attendanceCardPaymentModeDisagreementsWithAttendance: cardPaymentModeDisagreements,
      attendanceCardFields: attendanceCardFields,
      designRecommendation: 'Preserve Patient_Cards and AttendanceCards as separate historical card records linked through verified legacy patient/attendance crosswalks. Do not infer current card validity from future End_Dt values.',
    },
    approvedAttendanceTypeCrosswalk: [
      { legacyId: 1, legacyDescription: 'Unknown', target: 'walk_in', status: 'review_required' },
      { legacyId: 2, legacyDescription: 'Chronic illment', target: 'chronic_followup', status: 'proposed' },
      { legacyId: 3, legacyDescription: 'Emergency Case', target: 'emergency_acute', status: 'proposed' },
      { legacyId: 4, legacyDescription: 'General OPD', target: 'general_consultation', status: 'proposed' },
      { legacyId: 5, legacyDescription: 'OBGY Specialist', target: 'specialist_consultation', status: 'proposed' },
      { legacyId: 6, legacyDescription: 'ANTENATAL/POSTNATAL', target: 'antenatal', status: 'approved_by_facility' },
      { legacyId: 7, legacyDescription: 'Delivery', target: 'delivery', status: 'proposed' },
      { legacyId: 8, legacyDescription: 'OPTH Specialist', target: 'specialist_consultation', status: 'proposed' },
      { legacyId: 9, legacyDescription: 'DENT Specialist', target: 'specialist_consultation', status: 'proposed' },
    ],
    safety: [
      'Reads only the completed copied archive snapshot; does not connect to HospitalBooks SQL Server.',
      'Target Patient and User access is read-only and limited to folder numbers or active-state counts.',
      'Does not read or export patient names, contact details, dates of birth, or clinical notes.',
      'Does not export target user IDs, usernames, or names.',
      'Does not create, update, merge, or delete any records.',
    ],
  };

  const outputDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outputDir, { recursive: true });
  const stamp = report.generatedAt.replace(/[:.]/g, '-');
  const base = path.join(outputDir, 'legacy-patient-attendance-identity-card-assessment-' + stamp);
  await writeFile(base + '.json', JSON.stringify(report, null, 2), 'utf8');
  const lines = [
    '# Legacy patient identity, actor and card-history assessment',
    '',
    '- Archive: ' + run.sourceServer + '/' + run.sourceDatabase,
    '- Snapshot: ' + run.runKey,
    '- Mode: read-only; archive plus aggregate-only target lookups',
    '',
    '## Source and target counts',
    ...Object.entries(report.sourceCounts).map(([key, value]) => '- ' + key + ': ' + value.toLocaleString('en-US')),
    '- Target patients: ' + targetPatients.length,
    '- Target users: ' + targetUserCounts.reduce((sum, item) => sum + item._count._all, 0),
    '',
    '## Patient identity',
    ...Object.entries(report.patientIdentity).map(([key, value]) => '- ' + key + ': ' + String(value)),
    '',
    '## Legacy actor references',
    ...Object.entries(sourceActorProfiles).map(([key, value]) => '- ' + key + ': ' + JSON.stringify(value)),
    '',
    '## Legacy staff/user lookup candidates',
    ...staffTableProfiles.map(item => '- dbo.' + item.table + ': ' + item.rows + ' rows; columns: ' + item.columns.join(', ')),
    '',
    '## Card history',
    ...Object.entries(report.cardHistory).map(([key, value]) => '- ' + key + ': ' + JSON.stringify(value)),
    '',
    '## Attendance type crosswalk',
    ...report.approvedAttendanceTypeCrosswalk.map(item => '- ' + item.legacyId + ' | ' + item.legacyDescription + ' | ' + item.target + ' | ' + item.status),
    '',
    '## Safety',
    ...report.safety.map(item => '- ' + item),
    '',
  ].join('\n');
  await writeFile(base + '.md', lines, 'utf8');
  console.log('LEGACY PATIENT / ATTENDANCE IDENTITY AND CARD ASSESSMENT COMPLETE');
  console.log(JSON.stringify(report, null, 2));
  console.log('Markdown report: ' + path.relative(process.cwd(), base + '.md'));
  console.log('JSON report: ' + path.relative(process.cwd(), base + '.json'));
}

main().catch(error => {
  console.error('Legacy patient/attendance identity assessment failed:', error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
