import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const DEFAULT_RUN_KEY = 'hospitalbooks-recopy-2026-12-17';
type Row = Record<string, unknown>;
const norm = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const result = String(value).trim().toUpperCase();
  return result.length ? result : null;
};
const first = (row: Row, aliases: string[]): unknown => {
  const keys = new Map(Object.keys(row).map(key => [key.toLowerCase(), key]));
  for (const alias of aliases) {
    const key = keys.get(alias.toLowerCase());
    if (key !== undefined && row[key] !== null && row[key] !== undefined && String(row[key]).trim() !== '') return row[key];
  }
  return null;
};
const dateKey = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
};
const canonicalKey = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value) as Row;
    const keys = Object.keys(parsed).sort();
    return JSON.stringify(keys.map(key => [key, norm(parsed[key])]));
  } catch {
    return null;
  }
};
function requiredString(value: string | undefined, name: string): string {
  if (!value) throw new Error('Missing ' + name);
  return value;
}
async function main() {
  const runKey = process.argv.find(value => value.startsWith('--run-key='))?.slice('--run-key='.length) || DEFAULT_RUN_KEY;
  const database = requiredString(process.env.LEGACY_SQLSERVER_DATABASE, 'LEGACY_SQLSERVER_DATABASE');
  const run = await prisma.legacyArchiveRun.findUnique({
    where: { sourceSystem_sourceDatabase_runKey: { sourceSystem: 'sqlserver', sourceDatabase: database, runKey } },
    select: { id: true, runKey: true, status: true, sourceServer: true, sourceDatabase: true },
  });
  if (!run) throw new Error('Archive run not found for ' + database + ' / ' + runKey);
  if (run.status !== 'completed') throw new Error('Archive run is not completed: ' + run.status);

  const loadTable = async (tableName: string) => {
    const table = await prisma.legacyArchiveTable.findUnique({
      where: { runId_sourceSchema_sourceTable: { runId: run.id, sourceSchema: 'dbo', sourceTable: tableName } },
      select: { id: true, status: true, expectedCount: true, archivedCount: true, primaryKey: true },
    });
    if (!table || table.status !== 'completed') throw new Error('Archive table missing or incomplete: dbo.' + tableName);
    const rows = await prisma.legacyArchiveRow.findMany({
      where: { tableId: table.id },
      select: { sourcePrimaryKey: true, payload: true },
    });
    if (BigInt(rows.length) !== table.archivedCount) throw new Error('Archived row count does not match metadata for dbo.' + tableName);
    return { table, rows: rows.map(row => ({
      pk: canonicalKey(row.sourcePrimaryKey),
      payload: row.payload as Row,
    })) };
  };

  console.log('READ-ONLY PATIENT / ATTENDANCE MIGRATION PREVIEW');
  console.log('Archive snapshot: ' + run.runKey);
  console.log('Loading archived patient and attendance rows; output contains aggregate counts only.');

  const [patientsArchive, attendanceArchive, patientCardsArchive, genderArchive, paymentModesArchive] = await Promise.all([
    loadTable('Patients'),
    loadTable('Attendance'),
    loadTable('Patient_Cards'),
    loadTable('Gender'),
    loadTable('Payment_Modes'),
  ]);
  const genderTableMetadata = await prisma.legacyArchiveTable.findMany({
    where: { runId: run.id, sourceSchema: 'dbo' },
    select: { id: true, sourceTable: true, archivedCount: true, status: true },
  });
  const genderLookupTables = await Promise.all(genderTableMetadata
    .filter(table => /(gender|sex)/i.test(table.sourceTable) && table.status === 'completed')
    .map(async table => {
      const sample = await prisma.legacyArchiveRow.findFirst({
        where: { tableId: table.id },
        select: { payload: true },
      });
      return {
        table: table.sourceTable,
        archivedRows: Number(table.archivedCount),
        columns: Object.keys((sample?.payload ?? {}) as Row).sort(),
      };
    }));
  const paymentModeLookupTables = await Promise.all(genderTableMetadata
    .filter(table => /(payment|paymode|mode)/i.test(table.sourceTable) && table.status === 'completed')
    .map(async table => {
      const sample = await prisma.legacyArchiveRow.findFirst({ where: { tableId: table.id }, select: { payload: true } });
      return { table: table.sourceTable, archivedRows: Number(table.archivedCount), columns: Object.keys((sample?.payload ?? {}) as Row).sort() };
    }));
  const patientPk = Array.isArray(patientsArchive.table.primaryKey)
    ? patientsArchive.table.primaryKey.map(String)
    : [];
  const attendancePk = Array.isArray(attendanceArchive.table.primaryKey)
    ? attendanceArchive.table.primaryKey.map(String)
    : [];
  if (patientPk.length !== 1) throw new Error('Patients must have a single-column archived primary key for this preview; found ' + patientPk.length);
  if (attendancePk.length !== 1) throw new Error('Attendance must have a single-column archived primary key for this preview; found ' + attendancePk.length);

  const sourcePatients = patientsArchive.rows;
  const sourceAttendances = attendanceArchive.rows;
  const sourcePatientCards = patientCardsArchive.rows;
  const sourceGenders = genderArchive.rows;
  const sourcePaymentModes = paymentModesArchive.rows;
  const paymentModeDescriptions = new Map(sourcePaymentModes.map(row => [norm(first(row.payload, ['Payment_Mode_ID'])), norm(first(row.payload, ['Description', 'Desciption', 'Shortname']))]));
  const genderDescriptions = new Map(sourceGenders.map(row => [norm(first(row.payload, ['Gender_ID'])), norm(first(row.payload, ['Description']))]));
  const canonicalGender = (value: unknown): string | null => {
    const description = genderDescriptions.get(norm(value)) ?? norm(value);
    if (!description) return null;
    if (/^(M|MALE|MAN)$/i.test(description)) return 'MALE';
    if (/^(F|FEMALE|WOMAN)$/i.test(description)) return 'FEMALE';
    if (/^(O|OTHER)$/i.test(description)) return 'OTHER';
    return null;
  };
  const patientIdAlias = [patientPk[0], 'Patient_ID', 'PatientId', 'PatientID'];
  const folderAlias = ['Folder_No', 'FolderNo', 'Folder_Number', 'FolderNumber', 'OPDNo', 'NewOPDID'];
  const nhisAlias = ['NHIS_No', 'NHISNo', 'NHIS_Number', 'NHISNumber', 'Card_No'];
  const ghanaCardAlias = ['Ghana_Card_No', 'GhanaCardNo', 'Ghana_Card_Number', 'GhanaCardNumber'];
  const dobAlias = ['Birth_Dt', 'DOB', 'DateOfBirth', 'Date_of_Birth', 'BirthDate'];
  const genderAlias = ['Gender_ID', 'Gender', 'Sex'];
  const surnameAlias = ['Last_Name', 'Surname', 'LastName'];
  const firstNamesAlias = ['First_Name', 'FirstName'];
  const middleNamesAlias = ['Middle_Name', 'MiddleName'];

  const sourceIdCounts = new Map<string, number>();
  const sourceFolderCounts = new Map<string, number>();
  const sourceNhisCounts = new Map<string, number>();
  const sourceGhanaCounts = new Map<string, number>();
  const sourceIdToFolder = new Map<string, string | null>();
  let patientsWithoutSourceId = 0;
  let patientsWithoutFolder = 0;
  let patientsWithFolder = 0;
  let patientsWithNhis = 0;
  let patientsWithGhanaCard = 0;
  let patientsWithUsableDemographics = 0;
  const sourceDobValid = sourcePatients.filter(item => dateKey(first(item.payload, dobAlias))).length;
  const sourceGenderValid = sourcePatients.filter(item => canonicalGender(first(item.payload, genderAlias))).length;
  const sourceSurnameValid = sourcePatients.filter(item => norm(first(item.payload, surnameAlias))).length;
  const sourceOtherNamesValid = sourcePatients.filter(item => norm([first(item.payload, firstNamesAlias), first(item.payload, middleNamesAlias)].filter(Boolean).join(' '))).length;

  for (const item of sourcePatients) {
    const id = norm(first(item.payload, patientIdAlias));
    const folder = norm(first(item.payload, folderAlias));
    const nhis = norm(first(item.payload, nhisAlias));
    const ghana = norm(first(item.payload, ghanaCardAlias));
    if (!id) patientsWithoutSourceId++;
    else {
      sourceIdCounts.set(id, (sourceIdCounts.get(id) || 0) + 1);
      sourceIdToFolder.set(id, folder);
    }
    if (!folder) patientsWithoutFolder++;
    else { patientsWithFolder++; sourceFolderCounts.set(folder, (sourceFolderCounts.get(folder) || 0) + 1); }
    if (nhis) { patientsWithNhis++; sourceNhisCounts.set(nhis, (sourceNhisCounts.get(nhis) || 0) + 1); }
    if (ghana) { patientsWithGhanaCard++; sourceGhanaCounts.set(ghana, (sourceGhanaCounts.get(ghana) || 0) + 1); }
    if (dateKey(first(item.payload, dobAlias)) && canonicalGender(first(item.payload, genderAlias)) &&
        norm(first(item.payload, surnameAlias)) && norm([first(item.payload, firstNamesAlias), first(item.payload, middleNamesAlias)].filter(Boolean).join(' '))) patientsWithUsableDemographics++;
  }

  const sourceCardNumbers = new Map<string, number>();
  const sourceCardIds = new Map<string, string | null>();
  let cardRowsWithoutPatientId = 0;
  const cardPaymentModeCounts = new Map<string, number>();
  for (const card of sourcePatientCards) {
    const patientId = norm(first(card.payload, ['Patient_ID', 'PatientId', 'PatientID']));
    const cardId = norm(first(card.payload, ['Card_ID', 'CardId', 'CardID']));
    const cardNo = norm(first(card.payload, ['Card_No', 'CardNo', 'CardNumber']));
    const paymentModeId = norm(first(card.payload, ['Payment_Mode_ID', 'PaymentModeID', 'PaymentModeId']));
    if (paymentModeId) cardPaymentModeCounts.set(paymentModeId, (cardPaymentModeCounts.get(paymentModeId) || 0) + 1);
    if (!patientId) cardRowsWithoutPatientId++;
    if (cardId) sourceCardIds.set(cardId, patientId);
    if (cardNo) sourceCardNumbers.set(cardNo, (sourceCardNumbers.get(cardNo) || 0) + 1);
  }

  const [targetPatients, operationalAttendanceCount] = await Promise.all([
    prisma.patient.findMany({
      select: { id: true, registeredBy: true, folderNumber: true, nhisNumber: true, ghanaCardNumber: true, dateOfBirth: true, gender: true, surname: true, otherNames: true },
    }),
    prisma.attendance.count(),
  ]);
  const targetFolder = new Set(targetPatients.map(row => norm(row.folderNumber)).filter((v): v is string => Boolean(v)));
  const targetNhis = new Set(targetPatients.map(row => norm(row.nhisNumber)).filter((v): v is string => Boolean(v)));
  const targetGhana = new Set(targetPatients.map(row => norm(row.ghanaCardNumber)).filter((v): v is string => Boolean(v)));
  const targetDemographic = new Set(targetPatients.map(row => [
    dateKey(row.dateOfBirth), norm(row.gender), norm(row.surname), norm(row.otherNames),
  ].join('|')).filter(value => !value.startsWith('null|') && !value.includes('|null')));
  const targetDob = new Set(targetPatients.map(row => dateKey(row.dateOfBirth)).filter((v): v is string => Boolean(v)));
  const targetGender = new Set(targetPatients.map(row => norm(row.gender)).filter((v): v is string => Boolean(v)));
  const targetSurname = new Set(targetPatients.map(row => norm(row.surname)).filter((v): v is string => Boolean(v)));
  const targetOtherNames = new Set(targetPatients.map(row => norm(row.otherNames)).filter((v): v is string => Boolean(v)));
  const targetDobGender = new Set(targetPatients.map(row => [dateKey(row.dateOfBirth), norm(row.gender)].join('|')).filter(value => !value.startsWith('null|') && !value.endsWith('|null')));
  const targetDobSurname = new Set(targetPatients.map(row => [dateKey(row.dateOfBirth), norm(row.surname)].join('|')).filter(value => !value.startsWith('null|') && !value.endsWith('|null')));
  const targetDobOtherNames = new Set(targetPatients.map(row => [dateKey(row.dateOfBirth), norm(row.otherNames)].join('|')).filter(value => !value.startsWith('null|') && !value.endsWith('|null')));
  const targetGenderSurname = new Set(targetPatients.map(row => [norm(row.gender), norm(row.surname)].join('|')).filter(value => !value.startsWith('null|') && !value.endsWith('|null')));
  const targetSurnameOtherNames = new Set(targetPatients.map(row => [norm(row.surname), norm(row.otherNames)].join('|')).filter(value => !value.startsWith('null|') && !value.endsWith('|null')));
  const demographicOverlap = {
    dob: 0, gender: 0, surname: 0, otherNames: 0,
    dobAndGender: 0, dobAndSurname: 0, dobAndOtherNames: 0,
    genderAndSurname: 0, surnameAndOtherNames: 0,
  };
  for (const item of sourcePatients) {
    const dob = dateKey(first(item.payload, dobAlias));
    const gender = canonicalGender(first(item.payload, genderAlias));
    const surname = norm(first(item.payload, surnameAlias));
    const otherNames = norm([first(item.payload, firstNamesAlias), first(item.payload, middleNamesAlias)].filter(Boolean).join(' '));
    if (dob && targetDob.has(dob)) demographicOverlap.dob++;
    if (gender && targetGender.has(gender)) demographicOverlap.gender++;
    if (surname && targetSurname.has(surname)) demographicOverlap.surname++;
    if (otherNames && targetOtherNames.has(otherNames)) demographicOverlap.otherNames++;
    if (dob && gender && targetDobGender.has([dob, gender].join('|'))) demographicOverlap.dobAndGender++;
    if (dob && surname && targetDobSurname.has([dob, surname].join('|'))) demographicOverlap.dobAndSurname++;
    if (dob && otherNames && targetDobOtherNames.has([dob, otherNames].join('|'))) demographicOverlap.dobAndOtherNames++;
    if (gender && surname && targetGenderSurname.has([gender, surname].join('|'))) demographicOverlap.genderAndSurname++;
    if (surname && otherNames && targetSurnameOtherNames.has([surname, otherNames].join('|'))) demographicOverlap.surnameAndOtherNames++;
  }
  const targetGenderCounts = new Map<string, number>();
  const targetSeedMarkerCount = targetPatients.filter(row => row.id.startsWith('seedpat-')).length;
  const targetRegisteredByDistinctCount = new Set(targetPatients.map(row => norm(row.registeredBy)).filter((v): v is string => Boolean(v))).size;
  const targetDobValid = targetPatients.filter(row => dateKey(row.dateOfBirth)).length;
  const targetSurnameValid = targetPatients.filter(row => norm(row.surname)).length;
  const targetOtherNamesValid = targetPatients.filter(row => norm(row.otherNames)).length;
  for (const patient of targetPatients) {
    const gender = norm(patient.gender) ?? 'NULL';
    targetGenderCounts.set(gender, (targetGenderCounts.get(gender) || 0) + 1);
  }

  const countMatchingDistinct = (values: Map<string, number>, target: Set<string>) =>
    [...values.keys()].filter(value => target.has(value)).length;
  const sourceFolderDistinct = new Set(sourceFolderCounts.keys());
  const sourceNhisDistinct = new Set(sourceNhisCounts.keys());
  const sourceGhanaDistinct = new Set(sourceGhanaCounts.keys());
  const sourceCardDistinct = new Set(sourceCardNumbers.keys());
  const folderMatches = countMatchingDistinct(sourceFolderCounts, targetFolder);
  const nhisMatches = countMatchingDistinct(sourceNhisCounts, targetNhis);
  const ghanaMatches = countMatchingDistinct(sourceGhanaCounts, targetGhana);
  const demographicMatches = sourcePatients.filter(item => {
    const key = [
      dateKey(first(item.payload, dobAlias)),
      canonicalGender(first(item.payload, genderAlias)),
      norm(first(item.payload, surnameAlias)),
      norm([first(item.payload, firstNamesAlias), first(item.payload, middleNamesAlias)].filter(Boolean).join(' ')),
    ].join('|');
    return !key.startsWith('null|') && !key.includes('|null') && targetDemographic.has(key);
  }).length;

  const attendancePatientAlias = ['Patient_ID', 'PatientId', 'PatientID'];
  const attendanceIdAlias = [attendancePk[0], 'Attendance_ID', 'AttendanceId', 'AttendanceID'];
  const sourcePatientIds = new Set(sourcePatients.map(item => norm(first(item.payload, patientIdAlias))).filter((v): v is string => Boolean(v)));
  const attendanceIds = new Map<string, number>();
  let attendanceCardPatientMismatches = 0;
  let attendanceRowsWithPatientId = 0;
  let attendanceRowsWithoutPatientId = 0;
  let attendanceRowsLinkedToSourcePatient = 0;
  let attendanceRowsWithOrphanPatientLink = 0;
  let attendanceRowsWithFolderMatchedToOperationalPatient = 0;
  let attendanceRowsWithUnmatchedOperationalPatient = 0;
  let attendanceRowsWithoutAttendanceId = 0;
  for (const item of sourceAttendances) {
    const attendanceId = norm(first(item.payload, attendanceIdAlias));
    const patientId = norm(first(item.payload, attendancePatientAlias));
    const cardId = norm(first(item.payload, ['Card_ID', 'CardId', 'CardID']));
    if (cardId && sourceCardIds.has(cardId) && sourceCardIds.get(cardId) !== patientId) attendanceCardPatientMismatches++;
    if (!attendanceId) attendanceRowsWithoutAttendanceId++;
    else attendanceIds.set(attendanceId, (attendanceIds.get(attendanceId) || 0) + 1);
    if (!patientId) { attendanceRowsWithoutPatientId++; continue; }
    attendanceRowsWithPatientId++;
    if (sourcePatientIds.has(patientId)) {
      attendanceRowsLinkedToSourcePatient++;
      const folder = sourceIdToFolder.get(patientId);
      if (folder && targetFolder.has(folder)) attendanceRowsWithFolderMatchedToOperationalPatient++;
      else attendanceRowsWithUnmatchedOperationalPatient++;
    } else attendanceRowsWithOrphanPatientLink++;
  }

  const duplicateGroups = (counts: Map<string, number>) => [...counts.values()].filter(count => count > 1).length;
  const report = {
    generatedAt: new Date().toISOString(),
    source: { server: run.sourceServer, database: run.sourceDatabase, archiveRunKey: run.runKey },
    mode: 'read-only comparison of archived source rows with current Veridian operational patients',
    sourceColumnDiagnostics: {
      patientsColumns: Object.keys(sourcePatients[0]?.payload ?? {}).sort(),
      attendanceColumns: Object.keys(sourceAttendances[0]?.payload ?? {}).sort(),
      patientCardsColumns: Object.keys(sourcePatientCards[0]?.payload ?? {}).sort(),
      genderLookupTables,
      paymentModeLookupTables,
      patientCardPaymentModeIdCounts: [...cardPaymentModeCounts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([paymentModeId, rows]) => ({ paymentModeId, rows, description: paymentModeDescriptions.get(paymentModeId) ?? 'UNRESOLVED' })),
      demographicFieldCoverage: {
        source: { validDateOfBirth: sourceDobValid, validGender: sourceGenderValid, validSurname: sourceSurnameValid, validOtherNames: sourceOtherNamesValid },
        operational: { validDateOfBirth: targetDobValid, validGender: targetPatients.length, validSurname: targetSurnameValid, validOtherNames: targetOtherNamesValid, genderCounts: [...targetGenderCounts.entries()].map(([gender, rows]) => ({ gender, rows })) },
      },
      genderIdDescriptions: [...genderDescriptions.entries()].filter(([id, description]) => id && description).map(([id, description]) => ({ id, description })),
      note: 'Column names and aggregate table counts only; no patient values are included. Use these names to validate identity and lookup mappings before interpreting zero-match counts.',
    },
    summary: {
      archivedPatients: sourcePatients.length,
      operationalPatients: targetPatients.length,
      operationalAttendances: operationalAttendanceCount,
      archivedAttendances: sourceAttendances.length,
      patientRowsWithoutSourceId: patientsWithoutSourceId,
      patientRowsWithoutFolderNumber: patientsWithoutFolder,
      patientsWithUsableDemographicComposite: patientsWithUsableDemographics,
      operationalPatientsWithSeedIdMarker: targetSeedMarkerCount,
      operationalPatientsWithoutSeedIdMarker: targetPatients.length - targetSeedMarkerCount,
      operationalRegisteredByDistinctCount: targetRegisteredByDistinctCount,
    },
    demographicOverlap,
    patientIdentity: {
      sourceDistinctFolderNumbers: sourceFolderDistinct.size,
      sourceFolderNumbersMatchingOperationalPatients: folderMatches,
      sourceDistinctNhisNumbersFromPatientsTable: sourceNhisDistinct.size,
      sourceNhisNumbersMatchingOperationalPatients: nhisMatches,
      sourceDistinctGhanaCardNumbersFromPatientsTable: sourceGhanaDistinct.size,
      sourceGhanaCardNumbersMatchingOperationalPatients: ghanaMatches,
      sourceDistinctPatientCardNumbers: sourceCardDistinct.size,
      archivedPatientCardRows: sourcePatientCards.length,
      patientCardRowsWithoutPatientId: cardRowsWithoutPatientId,
      sourcePatientRowsWithExactNameDobGenderCompositeMatch: demographicMatches,
      duplicateSourcePatientIds: duplicateGroups(sourceIdCounts),
      duplicateSourceFolderNumbers: duplicateGroups(sourceFolderCounts),
      duplicateSourceNhisNumbers: duplicateGroups(sourceNhisCounts),
      duplicateSourceGhanaCardNumbers: duplicateGroups(sourceGhanaCounts),
      note: 'Identifier overlaps and demographic composites are candidate matches only. No automatic patient merge or identity decision is made.',
    },
    attendanceLinks: {
      rowsWithPatientId: attendanceRowsWithPatientId,
      rowsWithoutPatientId: attendanceRowsWithoutPatientId,
      rowsLinkedToArchivedSourcePatient: attendanceRowsLinkedToSourcePatient,
      rowsWithOrphanPatientLink: attendanceRowsWithOrphanPatientLink,
      rowsLinkedToPatientWhoseFolderMatchesOperationalPatient: attendanceRowsWithFolderMatchedToOperationalPatient,
      rowsLinkedToPatientWithoutOperationalFolderMatch: attendanceRowsWithUnmatchedOperationalPatient,
      rowsWithoutAttendanceId: attendanceRowsWithoutAttendanceId,
      duplicateAttendanceIds: duplicateGroups(attendanceIds),
      attendanceCardPatientMismatches,
      note: 'Attendance matching is evaluated through the source patient link and folder-number candidate only; no attendance records are matched or changed in Veridian.',
    },
    safety: [
      'No SQL Server source records were read or modified by this preview; it reads the completed archive snapshot.',
      'No operational Veridian records were written or modified.',
      'Only aggregate counts are exported; patient identifiers, names, dates of birth, phone numbers and clinical values are not written to the report.',
      'This preview does not import, merge, create, update or delete patients or attendances.',
    ],
  };

  const outputDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outputDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const base = path.join(outputDir, 'legacy-patient-attendance-preview-' + stamp);
  await writeFile(base + '.json', JSON.stringify(report, null, 2), 'utf8');
  const lines = [
    '# Legacy patient and attendance migration preview', '',
    '- Source: ' + run.sourceServer + '/' + run.sourceDatabase,
    '- Archive snapshot: ' + run.runKey,
    '- Generated: ' + report.generatedAt,
    '- Mode: read-only aggregate comparison', '',
    '## Summary', '',
    ...Object.entries(report.summary).map(([key, value]) => '- ' + key + ': ' + value.toLocaleString('en-US')),
    '', '## Source column names (diagnostic)', '',
    '- Patients: ' + report.sourceColumnDiagnostics.patientsColumns.join(', '),
    '- Attendance: ' + report.sourceColumnDiagnostics.attendanceColumns.join(', '),
    '- Patient_Cards: ' + report.sourceColumnDiagnostics.patientCardsColumns.join(', '),
    ...report.sourceColumnDiagnostics.genderLookupTables.map(table => '- Gender lookup ' + table.table + ' (' + table.archivedRows.toLocaleString('en-US') + ' rows): ' + table.columns.join(', ')),
    ...report.sourceColumnDiagnostics.paymentModeLookupTables.map(table => '- Payment-mode lookup ' + table.table + ' (' + table.archivedRows.toLocaleString('en-US') + ' rows): ' + table.columns.join(', ')),
    ...report.sourceColumnDiagnostics.patientCardPaymentModeIdCounts.map(item => '- Patient card Payment_Mode_ID ' + item.paymentModeId + ' (' + item.description + '): ' + item.rows.toLocaleString('en-US') + ' rows'),
    '- Demographic field coverage (source): ' + JSON.stringify(report.sourceColumnDiagnostics.demographicFieldCoverage.source),
    '- Demographic field coverage (operational): ' + JSON.stringify(report.sourceColumnDiagnostics.demographicFieldCoverage.operational),
    '', '## Independent demographic overlap (source patient rows matching operational values)', '',
    ...Object.entries(report.demographicOverlap).map(([key, value]) => '- ' + key + ': ' + value.toLocaleString('en-US')),
    '', '## Patient identity candidates', '',
    ...Object.entries(report.patientIdentity).filter(([key]) => key !== 'note').map(([key, value]) => '- ' + key + ': ' + value.toLocaleString('en-US')),
    '', String(report.patientIdentity.note),
    '', '## Attendance relationship checks', '',
    ...Object.entries(report.attendanceLinks).filter(([key]) => key !== 'note').map(([key, value]) => '- ' + key + ': ' + value.toLocaleString('en-US')),
    '', String(report.attendanceLinks.note),
    '', '## Safety', '',
    ...report.safety.map(value => '- ' + value), '',
  ];
  await writeFile(base + '.md', lines.join('\n'), 'utf8');
  console.log('LEGACY PATIENT / ATTENDANCE PREVIEW COMPLETE');
  console.log(JSON.stringify(report, null, 2));
  console.log('Markdown report: ' + path.relative(process.cwd(), base + '.md'));
  console.log('JSON report: ' + path.relative(process.cwd(), base + '.json'));
  console.log('READ-ONLY: no source or operational Veridian records were modified.');
}
main().catch(error => {
  console.error('Legacy patient/attendance preview failed:', error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
