import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const DEFAULT_RUN_KEY = 'hospitalbooks-recopy-2026-12-17';
type Row = Record<string, unknown>;

const value = (row: Row, aliases: string[]): unknown => {
  const keys = new Map(Object.keys(row).map(key => [key.toLowerCase(), key]));
  for (const alias of aliases) {
    const key = keys.get(alias.toLowerCase());
    if (key !== undefined && row[key] !== null && row[key] !== undefined && String(row[key]).trim() !== '') return row[key];
  }
  return null;
};
const key = (v: unknown): string | null => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  return String(v).trim().toUpperCase();
};
const validDate = (v: unknown): Date | null => {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};
const attendanceDateFields = { start: ['Start_Dt', 'StartDate', 'Start_Date', 'BeginDate'], end: ['End_Dt', 'EndDate', 'End_Date'], created: ['Create_Dt', 'CreateDate', 'CreatedAt'] };

async function main() {
  const runKey = process.argv.find(v => v.startsWith('--run-key='))?.slice('--run-key='.length) || DEFAULT_RUN_KEY;
  const database = process.env.LEGACY_SQLSERVER_DATABASE;
  if (!database) throw new Error('Missing LEGACY_SQLSERVER_DATABASE');
  const run = await prisma.legacyArchiveRun.findUnique({
    where: { sourceSystem_sourceDatabase_runKey: { sourceSystem: 'sqlserver', sourceDatabase: database, runKey } },
    select: { id: true, runKey: true, status: true, sourceServer: true, sourceDatabase: true, completedAt: true },
  });
  if (!run) throw new Error('Archive run not found: ' + database + ' / ' + runKey);
  if (run.status !== 'completed') throw new Error('Archive run is not completed: ' + run.status);

  const names = ['Patients', 'Attendance', 'Patient_Cards', 'Gender', 'Payment_Modes'];
  const tables = await prisma.legacyArchiveTable.findMany({
    where: { runId: run.id, sourceSchema: 'dbo', sourceTable: { in: names } },
    select: { id: true, sourceTable: true, status: true, expectedCount: true, archivedCount: true, primaryKey: true, hasPrimaryKey: true },
  });
  const byName = new Map(tables.map(t => [t.sourceTable, t]));
  const loaded = new Map<string, { table: typeof tables[number]; rows: Array<{ sourcePrimaryKey: string | null; payload: Row }> }>();
  for (const name of names) {
    const table = byName.get(name);
    if (!table || table.status !== 'completed') throw new Error('Required archive table missing or incomplete: dbo.' + name);
    const rows = await prisma.legacyArchiveRow.findMany({
      where: { tableId: table.id },
      select: { sourcePrimaryKey: true, payload: true },
    });
    if (BigInt(rows.length) !== table.archivedCount) throw new Error('Archived count mismatch for dbo.' + name);
    loaded.set(name, { table, rows: rows.map(r => ({ sourcePrimaryKey: r.sourcePrimaryKey, payload: r.payload as Row })) });
  }

  const patients = loaded.get('Patients')!;
  const attendances = loaded.get('Attendance')!;
  const cards = loaded.get('Patient_Cards')!;
  const patientIdAliases = ['Patient_ID', 'PatientId', 'PatientID'];
  const attendancePatientAliases = patientIdAliases;
  const patientIdCounts = new Map<string, number>();
  const folderCounts = new Map<string, number>();
  let patientsWithId = 0, patientsWithFolder = 0, patientsWithDob = 0, patientsWithGender = 0;
  let patientsWithSurname = 0, patientsWithOtherNames = 0, patientsWithPhone = 0, patientsWithAddress = 0;
  for (const item of patients.rows) {
    const p = item.payload;
    const id = key(value(p, [...(Array.isArray(patients.table.primaryKey) ? patients.table.primaryKey.map(String) : []), ...patientIdAliases]));
    const folder = key(value(p, ['Folder_No', 'FolderNo', 'Folder_Number', 'FolderNumber', 'OPDNo', 'NewOPDID']));
    if (id) { patientsWithId++; patientIdCounts.set(id, (patientIdCounts.get(id) || 0) + 1); }
    if (folder) { patientsWithFolder++; folderCounts.set(folder, (folderCounts.get(folder) || 0) + 1); }
    if (validDate(value(p, ['Birth_Dt', 'DOB', 'DateOfBirth', 'Date_of_Birth', 'BirthDate']))) patientsWithDob++;
    if (key(value(p, ['Gender_ID', 'Gender', 'Sex']))) patientsWithGender++;
    if (key(value(p, ['Last_Name', 'Surname', 'LastName']))) patientsWithSurname++;
    if (key([value(p, ['First_Name', 'FirstName']), value(p, ['Middle_Name', 'MiddleName'])].filter(Boolean).join(' '))) patientsWithOtherNames++;
    if (key(value(p, ['Mobile_No', 'MobileNo', 'Phone', 'PhoneNo', 'Phone_No', 'Contact', 'Mobile']))) patientsWithPhone++;
    if (key(value(p, ['Address', 'Residential_Address', 'Location']))) patientsWithAddress++;
  }
  const sourcePatientIds = new Set(patientIdCounts.keys());
  const genderRows = loaded.get('Gender')!.rows;
  const paymentModeRows = loaded.get('Payment_Modes')!.rows;
  const genderIds = new Set(genderRows.map(r => key(value(r.payload, ['Gender_ID']))).filter((v): v is string => Boolean(v)));
  const paymentModeIds = new Set(paymentModeRows.map(r => key(value(r.payload, ['Payment_Mode_ID']))).filter((v): v is string => Boolean(v)));
  const cardIds = new Set(cards.rows.map(r => key(value(r.payload, ['Card_ID']))).filter((v): v is string => Boolean(v)));
  let patientsWithKnownGender = 0, patientsWithUnknownGender = 0;
  for (const item of patients.rows) {
    const genderId = key(value(item.payload, ['Gender_ID']));
    if (genderId && genderIds.has(genderId)) patientsWithKnownGender++;
    else patientsWithUnknownGender++;
  }
  const attendanceIdCounts = new Map<string, number>();
  let attendanceWithPatientId = 0, attendanceWithoutPatientId = 0, attendanceLinkedToPatient = 0, attendanceOrphanPatientLink = 0, attendanceWithoutId = 0;
  const attendanceDateCoverage = { start: 0, end: 0, created: 0 };
  const attendanceDateStats = {
    start: { earliest: null as Date | null, latest: null as Date | null, futureRows: 0 },
    end: { earliest: null as Date | null, latest: null as Date | null, futureRows: 0 },
    created: { earliest: null as Date | null, latest: null as Date | null, futureRows: 0 },
  };
  let futureStartDates = 0, futureEndDates = 0, reversedDateRanges = 0;
  const futureEndDateGroups = new Map<string, { count: number; startDates: Set<string>; rawTypes: Map<string, number> }>();
  let earliestAttendance: Date | null = null, latestAttendance: Date | null = null;
  const cardReference = { withCardId: 0, withoutCardId: 0, linkedToArchivedCard: 0, orphanCardId: 0 };
  const attendancePaymentMode = { withPaymentMode: 0, withoutPaymentMode: 0, knownPaymentMode: 0, unknownPaymentMode: 0 };
  for (const item of attendances.rows) {
    const a = item.payload;
    const patientId = key(value(a, attendancePatientAliases));
    const attendanceId = key(value(a, ['Attendance_ID', 'AttendanceId', 'AttendanceID']));
    if (patientId) {
      attendanceWithPatientId++;
      if (sourcePatientIds.has(patientId)) attendanceLinkedToPatient++;
      else attendanceOrphanPatientLink++;
    } else attendanceWithoutPatientId++;
    if (attendanceId) attendanceIdCounts.set(attendanceId, (attendanceIdCounts.get(attendanceId) || 0) + 1);
    else attendanceWithoutId++;
    const startDate = validDate(value(a, attendanceDateFields.start));
    const endDate = validDate(value(a, attendanceDateFields.end));
    if (startDate && startDate.getTime() > Date.now()) futureStartDates++;
    if (endDate && endDate.getTime() > Date.now()) futureEndDates++;
    if (endDate && endDate.getTime() > Date.now()) {
      const rawEnd = value(a, attendanceDateFields.end);
      const rawKey = String(rawEnd);
      const group = futureEndDateGroups.get(rawKey) || { count: 0, startDates: new Set<string>(), rawTypes: new Map<string, number>() };
      group.count++;
      if (startDate) group.startDates.add(startDate.toISOString());
      const rawType = rawEnd instanceof Date ? 'Date' : typeof rawEnd;
      group.rawTypes.set(rawType, (group.rawTypes.get(rawType) || 0) + 1);
      futureEndDateGroups.set(rawKey, group);
    }
    if (startDate && endDate && endDate < startDate) reversedDateRanges++;
    const cardId = key(value(a, ['Card_ID', 'CardId', 'CardID']));
    if (cardId) { cardReference.withCardId++; if (cardIds.has(cardId)) cardReference.linkedToArchivedCard++; else cardReference.orphanCardId++; }
    else cardReference.withoutCardId++;
    const paymentModeId = key(value(a, ['payment_mode_id', 'Payment_Mode_ID']));
    if (paymentModeId) { attendancePaymentMode.withPaymentMode++; if (paymentModeIds.has(paymentModeId)) attendancePaymentMode.knownPaymentMode++; else attendancePaymentMode.unknownPaymentMode++; }
    else attendancePaymentMode.withoutPaymentMode++;
    for (const [field, aliases] of Object.entries(attendanceDateFields) as Array<[keyof typeof attendanceDateCoverage, string[]]>) {
      const d = validDate(value(a, aliases));
      if (d) {
        attendanceDateCoverage[field]++;
        if (!earliestAttendance || d < earliestAttendance) earliestAttendance = d;
        if (!latestAttendance || d > latestAttendance) latestAttendance = d;
        const stats = attendanceDateStats[field];
        if (!stats.earliest || d < stats.earliest) stats.earliest = d;
        if (!stats.latest || d > stats.latest) stats.latest = d;
        if (d.getTime() > Date.now()) stats.futureRows++;
      }
    }
  }
  let cardRowsWithPatientId = 0, cardRowsWithoutPatientId = 0, cardRowsLinkedToPatient = 0, cardRowsWithOrphanPatientLink = 0;
  const cardPaymentMode = { withPaymentMode: 0, withoutPaymentMode: 0, knownPaymentMode: 0, unknownPaymentMode: 0 };
  for (const item of cards.rows) {
    const paymentModeId = key(value(item.payload, ['Payment_Mode_ID', 'PaymentModeId']));
    if (paymentModeId) { cardPaymentMode.withPaymentMode++; if (paymentModeIds.has(paymentModeId)) cardPaymentMode.knownPaymentMode++; else cardPaymentMode.unknownPaymentMode++; }
    else cardPaymentMode.withoutPaymentMode++;
    const patientId = key(value(item.payload, patientIdAliases));
    if (!patientId) cardRowsWithoutPatientId++;
    else {
      cardRowsWithPatientId++;
      if (sourcePatientIds.has(patientId)) cardRowsLinkedToPatient++;
      else cardRowsWithOrphanPatientLink++;
    }
  }
  const duplicateGroups = (counts: Map<string, number>) => [...counts.values()].filter(n => n > 1).length;
  const tableSummary = names.map(name => {
    const t = loaded.get(name)!.table;
    return {
      table: 'dbo.' + name,
      status: t.status,
      expectedRows: t.expectedCount === null ? null : Number(t.expectedCount),
      archivedRows: Number(t.archivedCount),
      countMatches: t.expectedCount === null ? null : t.expectedCount === t.archivedCount,
      hasPrimaryKey: t.hasPrimaryKey,
      primaryKeyColumns: Array.isArray(t.primaryKey) ? t.primaryKey : [],
      archivedColumns: [...new Set(loaded.get(name)!.rows.flatMap(r => Object.keys(r.payload)))].sort(),
    };
  });
  const report = {
    generatedAt: new Date().toISOString(),
    archive: { sourceServer: run.sourceServer, sourceDatabase: run.sourceDatabase, runKey: run.runKey, status: run.status, completedAt: run.completedAt },
    mode: 'archive-only read-only migration readiness preview; no operational tables queried',
    tables: tableSummary,
    patients: {
      archivedRows: patients.rows.length,
      rowsWithSourcePatientId: patientsWithId,
      rowsWithoutSourcePatientId: patients.rows.length - patientsWithId,
      duplicateSourcePatientIdGroups: duplicateGroups(patientIdCounts),
      rowsWithFolderNumber: patientsWithFolder,
      rowsWithoutFolderNumber: patients.rows.length - patientsWithFolder,
      duplicateFolderNumberGroups: duplicateGroups(folderCounts),
      demographicCoverage: {
        dateOfBirth: patientsWithDob,
        gender: patientsWithGender,
        knownGenderReference: patientsWithKnownGender,
        unknownOrMissingGenderReference: patientsWithUnknownGender,
        surname: patientsWithSurname,
        otherNames: patientsWithOtherNames,
        phone: patientsWithPhone,
        address: patientsWithAddress,
      },
    },
    attendances: {
      archivedRows: attendances.rows.length,
      rowsWithAttendanceId: attendances.rows.length - attendanceWithoutId,
      rowsWithoutAttendanceId: attendanceWithoutId,
      duplicateAttendanceIdGroups: duplicateGroups(attendanceIdCounts),
      rowsWithPatientId: attendanceWithPatientId,
      rowsWithoutPatientId: attendanceWithoutPatientId,
      rowsLinkedToArchivedPatient: attendanceLinkedToPatient,
      rowsWithOrphanPatientLink: attendanceOrphanPatientLink,
      dateCoverage: {
        startDateRows: attendanceDateCoverage.start,
        endDateRows: attendanceDateCoverage.end,
        createdDateRows: attendanceDateCoverage.created,
        earliestRecognizedDate: earliestAttendance?.toISOString() ?? null,
        latestRecognizedDate: latestAttendance?.toISOString() ?? null,
        futureStartDateRows: futureStartDates,
        futureEndDateRows: futureEndDates,
        endBeforeStartRows: reversedDateRanges,
        futureEndDatePatterns: [...futureEndDateGroups.entries()]
          .map(([endValue, group]) => ({
            endValue,
            rows: group.count,
            distinctStartDates: group.startDates.size,
            earliestStartDate: [...group.startDates].sort()[0] ?? null,
            latestStartDate: [...group.startDates].sort().slice(-1)[0] ?? null,
            rawValueTypes: Object.fromEntries(group.rawTypes),
          }))
          .sort((a, b) => b.rows - a.rows || a.endValue.localeCompare(b.endValue)),
        perField: Object.fromEntries(Object.entries(attendanceDateStats).map(([field, stats]) => [field, {
          earliest: stats.earliest?.toISOString() ?? null,
          latest: stats.latest?.toISOString() ?? null,
          futureRows: stats.futureRows,
        }])),
      },
      cardReference,
      paymentModeReference: attendancePaymentMode,
    },
    patientCards: {
      archivedRows: cards.rows.length,
      rowsWithPatientId: cardRowsWithPatientId,
      rowsWithoutPatientId: cardRowsWithoutPatientId,
      rowsLinkedToArchivedPatient: cardRowsLinkedToPatient,
      rowsWithOrphanPatientLink: cardRowsWithOrphanPatientLink,
      paymentModeReference: cardPaymentMode,
    },
    referenceLookups: {
      genders: genderRows.map(r => ({ id: value(r.payload, ['Gender_ID']), description: value(r.payload, ['Description']) })),
      paymentModes: paymentModeRows.map(r => ({ id: value(r.payload, ['Payment_Mode_ID']), description: value(r.payload, ['Description', 'Desciption']), shortName: value(r.payload, ['Shortname']), active: value(r.payload, ['Active']) })),
    },
    safety: [
      'Reads only the completed copied archive snapshot in Veridian.',
      'Does not connect to the HospitalBooks SQL Server.',
      'Does not query operational Patient or Attendance tables.',
      'Does not create, update, merge, or delete any records.',
      'Report contains aggregate counts, schema column names, and date range only; no patient identifiers, names, contact details, or clinical values.',
    ],
  };
  const outDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outDir, { recursive: true });
  const stamp = report.generatedAt.replace(/[:.]/g, '-');
  const base = path.join(outDir, 'legacy-patient-attendance-archive-preview-' + stamp);
  await writeFile(base + '.json', JSON.stringify(report, null, 2), 'utf8');
  const md = [
    '# Legacy patient and attendance archive-only preview', '',
    '- Archive: ' + run.sourceServer + '/' + run.sourceDatabase,
    '- Snapshot: ' + run.runKey,
    '- Status: ' + run.status,
    '- Mode: archive-only, read-only', '',
    '## Table reconciliation', '',
    ...tableSummary.map(t => '- ' + t.table + ': ' + t.archivedRows.toLocaleString('en-US') + ' archived; expected ' + (t.expectedRows ?? 'not recorded') + '; count match ' + t.countMatches + '; PK ' + t.primaryKeyColumns.join(', ')),
    '', '## Archived patient checks', '',
    ...Object.entries(report.patients).filter(([k]) => k !== 'demographicCoverage').map(([k, v]) => '- ' + k + ': ' + v.toLocaleString('en-US')),
    ...Object.entries(report.patients.demographicCoverage).map(([k, v]) => '- ' + k + ': ' + v.toLocaleString('en-US')),
    '', '## Archived attendance checks', '',
    ...Object.entries(report.attendances).filter(([k]) => k !== 'dateCoverage').map(([k, v]) => '- ' + k + ': ' + (typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v))),
    '- date coverage: ' + JSON.stringify(report.attendances.dateCoverage),
    '', '## Patient card relationships', '',
    ...Object.entries(report.patientCards).map(([k, v]) => '- ' + k + ': ' + (typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v))),
    '', '## Source columns', '',
    ...tableSummary.map(t => '- ' + t.table + ': ' + t.archivedColumns.join(', ')),
    '', '## Safety', '', ...report.safety.map(v => '- ' + v), '',
  ].join('\n');
  await writeFile(base + '.md', md, 'utf8');
  console.log('LEGACY PATIENT / ATTENDANCE ARCHIVE-ONLY PREVIEW COMPLETE');
  console.log(JSON.stringify(report, null, 2));
  console.log('Markdown report: ' + path.relative(process.cwd(), base + '.md'));
  console.log('JSON report: ' + path.relative(process.cwd(), base + '.json'));
}
main().catch(error => {
  console.error('Legacy archive-only preview failed:', error);
  process.exitCode = 1;
}).finally(async () => prisma.$disconnect());
