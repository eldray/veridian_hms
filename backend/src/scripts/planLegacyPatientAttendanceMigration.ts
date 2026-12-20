import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const DEFAULT_RUN_KEY = 'hospitalbooks-recopy-2026-12-17';
type Row = Record<string, unknown>;

const norm = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const result = String(value).trim();
  return result.length ? result : null;
};
const fieldKey = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const matches = (row: Row, aliases: string[]) => {
  const keys = new Map(Object.keys(row).map(key => [fieldKey(key), key]));
  for (const alias of aliases) {
    const key = keys.get(fieldKey(alias));
    if (key && row[key] !== null && row[key] !== undefined && String(row[key]).trim() !== '') return row[key];
  }
  return null;
};
const dateValue = (value: unknown) => {
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
};
const countValues = (rows: Row[], field: string) => {
  const counts = new Map<string, number>();
  let missing = 0;
  for (const row of rows) {
    const value = norm(matches(row, [field]));
    if (value === null) missing++;
    else counts.set(value, (counts.get(value) || 0) + 1);
  }
  const entries = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return {
    field,
    distinctValues: entries.length,
    missingRows: missing,
    values: entries.length <= 40 ? entries.map(([value, rows]) => ({ value, rows })) : [],
    valuesSuppressed: entries.length > 40,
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
  if (!run) throw new Error('Archive run not found: ' + database + ' / ' + runKey);
  if (run.status !== 'completed') throw new Error('Archive run is not completed: ' + run.status);

  const requiredNames = ['Patients', 'Attendance', 'Patient_Cards', 'Gender', 'Payment_Modes'];
  const tableMetadata = await prisma.legacyArchiveTable.findMany({
    where: { runId: run.id, sourceSchema: 'dbo' },
    select: { id: true, sourceTable: true, status: true, expectedCount: true, archivedCount: true, primaryKey: true, hasPrimaryKey: true },
  });
  const byName = new Map(tableMetadata.map(table => [table.sourceTable, table]));
  const load = async (name: string) => {
    const table = byName.get(name);
    if (!table || table.status !== 'completed') throw new Error('Required archive table missing or incomplete: dbo.' + name);
    const rows = await prisma.legacyArchiveRow.findMany({
      where: { tableId: table.id },
      select: { payload: true },
    });
    if (BigInt(rows.length) !== table.archivedCount) throw new Error('Archived count mismatch for dbo.' + name);
    return { table, rows: rows.map(row => row.payload as Row) };
  };

  const [patients, attendances, cards, genders, paymentModes] = await Promise.all(requiredNames.map(load));
  const loadOptional = async (name: string) => {
    const table = byName.get(name);
    if (!table || table.status !== 'completed') return { available: false, rows: [] as Row[], archivedRows: table ? Number(table.archivedCount) : null };
    const rows = await prisma.legacyArchiveRow.findMany({ where: { tableId: table.id }, select: { payload: true } });
    if (BigInt(rows.length) !== table.archivedCount) throw new Error('Archived count mismatch for dbo.' + name);
    return { available: true, rows: rows.map(row => row.payload as Row), archivedRows: rows.length };
  };
  const [attendanceTypes, opdIpd, attendanceStatuses, attendanceCards] = await Promise.all([
    loadOptional('Attendance_Types'),
    loadOptional('OPD_IPD'),
    loadOptional('Attendance_Status'),
    loadOptional('AttendanceCards'),
  ]);
  const wardTables = tableMetadata.filter(table => table.status === 'completed' && /ward/i.test(table.sourceTable));
  const wardLookupProfiles = await Promise.all(wardTables.map(async table => {
    const rows = await prisma.legacyArchiveRow.findMany({ where: { tableId: table.id }, select: { payload: true } });
    return {
      table: table.sourceTable,
      archivedRows: rows.length,
      values: rows.slice(0, 100).map(item => {
        const row = item.payload as Row;
        return {
          id: norm(matches(row, ['ward_id', 'Ward_ID', 'wardId', 'id', 'WardID'])),
          description: norm(matches(row, ['description', 'ward_name', 'name', 'WardName'])),
          status: norm(matches(row, ['status_id', 'Status_ID', 'is_active', 'Active'])),
        };
      }),
      valuesTruncated: rows.length > 100,
    };
  }));
  const attendanceFields = Object.keys(attendances.rows[0] ?? {});
  const categoricalFields = attendanceFields.filter(field =>
    /(status|type|mode|opd|ipd|class|category|disposition|payment|ward|admission)/i.test(field)
  );
  const attendanceProfiles = categoricalFields.map(field => countValues(attendances.rows, field));

  const lookupCandidates = tableMetadata.filter(table =>
    table.status === 'completed' &&
    /(attendance|admission|opd|ipd|status|type|payment|paymode|gender|sex)/i.test(table.sourceTable) &&
    !requiredNames.includes(table.sourceTable)
  );
  const lookupProfiles = await Promise.all(lookupCandidates.map(async table => {
    const sample = await prisma.legacyArchiveRow.findFirst({
      where: { tableId: table.id },
      select: { payload: true },
    });
    const columns = Object.keys((sample?.payload ?? {}) as Row);
    return {
      table: table.sourceTable,
      archivedRows: Number(table.archivedCount),
      columns,
    };
  }));

  const patientIdAliases = ['Patient_ID', 'PatientId', 'PatientID'];
  const patientIds = new Set(patients.rows.map(row => norm(matches(row, patientIdAliases))).filter((value): value is string => Boolean(value)));
  const attendancePatientIds = attendances.rows.map(row => norm(matches(row, patientIdAliases)));
  const attendanceLinked = attendancePatientIds.filter(value => value && patientIds.has(value)).length;
  const attendanceOrphans = attendancePatientIds.filter(value => value && !patientIds.has(value)).length;
  const attendanceMissingPatient = attendancePatientIds.filter(value => !value).length;

  const patientFolder = patients.rows.map(row => norm(matches(row, ['Folder_No', 'FolderNo', 'Folder_Number', 'FolderNumber', 'OPDNo', 'NewOPDID'])));
  const folderCounts = new Map<string, number>();
  for (const folder of patientFolder) if (folder) folderCounts.set(folder, (folderCounts.get(folder) || 0) + 1);
  const duplicateFolderGroups = [...folderCounts.values()].filter(count => count > 1).length;

  const futureEndDates = attendances.rows.filter(row => {
    const date = dateValue(matches(row, ['End_Dt', 'EndDate', 'End_Date']));
    return Boolean(date && date.getTime() > Date.now());
  }).length;
  const missingStartDates = attendances.rows.filter(row => !dateValue(matches(row, ['Start_Dt', 'StartDate', 'Start_Date', 'BeginDate']))).length;

  const summarizeLookup = (rows: Row[], idAliases: string[], descriptionAliases: string[], extraAliases: string[] = []) =>
    rows.map(row => ({
      id: norm(matches(row, idAliases)),
      description: norm(matches(row, descriptionAliases)),
      extra: norm(matches(row, extraAliases)),
    }));
  const attendanceTypeLookup = summarizeLookup(attendanceTypes.rows,
    ['Attendance_Type_ID', 'AttendanceTypeID'], ['Description', 'sp_desc', 'ShortDesc'], ['sp_code']);
  const opdIpdLookup = summarizeLookup(opdIpd.rows,
    ['OPD_IPD_ID', 'OPDIPDID'], ['Description', 'Code']);
  const attendanceStatusLookup = summarizeLookup(attendanceStatuses.rows,
    ['Status_ID', 'StatusID'], ['Description'], ['Allow_Update']);
  const attendanceCardPatientIds = attendanceCards.rows.map(row => norm(matches(row, ['Attendance_ID', 'AttendanceID'])));
  const attendanceCardIds = attendanceCards.rows.map(row => norm(matches(row, ['Card_ID', 'CardID'])));
  const attendanceCardMissingAttendance = attendanceCardPatientIds.filter(value => !value).length;
  const attendanceCardUniqueAttendance = new Set(attendanceCardPatientIds.filter((value): value is string => Boolean(value))).size;
  const attendanceCardPaymentModes = countValues(attendanceCards.rows, 'Payment_Mode_ID');
  const attendanceCardEndDateFuture = attendanceCards.rows.filter(row => {
    const date = dateValue(matches(row, ['End_Dt', 'EndDate', 'End_Date']));
    return Boolean(date && date.getTime() > Date.now());
  }).length;

  const paymentModeSummary = paymentModes.rows.map(row => ({
    id: norm(matches(row, ['Payment_Mode_ID', 'PaymentModeID', 'PaymentModeId'])),
    description: norm(matches(row, ['Description', 'Desciption'])),
    shortName: norm(matches(row, ['Shortname', 'ShortName'])),
    active: norm(matches(row, ['Active', 'IsActive'])),
  }));
  const genderSummary = genders.rows.map(row => ({
    id: norm(matches(row, ['Gender_ID', 'GenderId'])),
    description: norm(matches(row, ['Description', 'Gender', 'Sex'])),
  }));

  const report = {
    generatedAt: new Date().toISOString(),
    archive: {
      sourceServer: run.sourceServer,
      sourceDatabase: run.sourceDatabase,
      runKey: run.runKey,
      status: run.status,
      completedAt: run.completedAt,
    },
    mode: 'archive-only read-only migration planning; no operational Patient, Attendance, User, or InsuranceProvider tables queried',
    sourceCounts: {
      patients: patients.rows.length,
      attendances: attendances.rows.length,
      patientCards: cards.rows.length,
      genderLookupRows: genders.rows.length,
      paymentModeLookupRows: paymentModes.rows.length,
      attendanceCardRows: attendanceCards.archivedRows ?? 0,
    },
    relationshipChecks: {
      distinctSourcePatientIds: patientIds.size,
      attendanceRowsLinkedToArchivedPatient: attendanceLinked,
      attendanceRowsWithOrphanPatientId: attendanceOrphans,
      attendanceRowsWithoutPatientId: attendanceMissingPatient,
      duplicateFolderNumberGroups: duplicateFolderGroups,
      missingAttendanceStartDates: missingStartDates,
      futureAttendanceEndDatesForReview: futureEndDates,
      attendanceCardRowsWithMissingAttendanceId: attendanceCardMissingAttendance,
      distinctAttendanceIdsInAttendanceCards: attendanceCardUniqueAttendance,
      attendanceCardRowsWithFutureEndDate: attendanceCardEndDateFuture,
    },
    sourcePaymentModes: paymentModeSummary,
    sourceGenders: genderSummary,
    attendanceTypeLookup: { available: attendanceTypes.available, values: attendanceTypeLookup },
    opdIpdLookup: { available: opdIpd.available, values: opdIpdLookup },
    attendanceStatusLookup: { available: attendanceStatuses.available, values: attendanceStatusLookup },
    attendanceCardPaymentModeProfile: attendanceCardPaymentModes,
    wardLookupProfiles,
    attendanceCategoricalProfiles: attendanceProfiles,
    candidateLookupTables: lookupProfiles,
    targetSchemaConstraints: {
      patient: {
        requiredFields: ['folderNumber (unique)', 'surname', 'otherNames', 'gender', 'dateOfBirth', 'contact', 'address', 'registeredBy'],
        genderEnum: ['male', 'female', 'other'],
        paymentModeEnum: ['cash', 'nhis', 'private_insurance', 'corporate'],
        insuranceProviderRelation: 'optional InsuranceProvider relation; resolve by provider name, never legacy numeric ID',
      },
      attendance: {
        requiredFields: ['attendanceNumber (unique)', 'attendanceType', 'paymentMode', 'createdById'],
        patientRelation: 'patientId is optional in schema but migration should link every historical patient attendance to a verified Patient crosswalk',
        enums: {
          attendanceType: ['emergency_acute', 'antenatal', 'postnatal', 'immunization', 'chronic_followup', 'specialist_consultation', 'delivery', 'surgery', 'general_consultation', 'walk_in'],
          encounterCategory: ['opd', 'ipd', 'daycase'],
          visitCategory: ['general', 'specialist', 'emergency', 'inpatient'],
          status: ['pending', 'in_progress', 'admitted', 'discharged', 'completed', 'referred', 'absconded', 'expired', 'cancelled'],
        },
        endDate: 'No direct Attendance end-date field; retain source End_Dt in immutable legacy provenance and quarantine the 96 future dates.',
      },
      patientCards: 'No dedicated PatientCard model; preserve card rows in legacy archive until a separate representation is approved.',
      auditUsers: 'Patient.registeredBy and Attendance.createdById require real existing User IDs; do not fabricate a user or use a hard-coded ID.',
      provenance: 'LegacyImportRecord stores source keys and payloads, but does not itself provide a direct target Patient/Attendance foreign-key crosswalk.',
    },
    safety: [
      'Reads only the completed copied archive snapshot.',
      'Does not connect to HospitalBooks SQL Server.',
      'Does not query operational Patient, Attendance, User, or InsuranceProvider tables.',
      'Does not create, update, merge, or delete any records.',
      'Reports categorical aggregates and lookup descriptions only; no patient identifiers, names, contact details, dates of birth, or clinical notes are exported.',
    ],
  };

  const outputDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outputDir, { recursive: true });
  const stamp = report.generatedAt.replace(/[:.]/g, '-');
  const base = path.join(outputDir, 'legacy-patient-attendance-migration-plan-' + stamp);
  await writeFile(base + '.json', JSON.stringify(report, null, 2), 'utf8');
  const lines = [
    '# Legacy patient and attendance migration plan',
    '',
    '- Archive: ' + run.sourceServer + '/' + run.sourceDatabase,
    '- Snapshot: ' + run.runKey,
    '- Mode: archive-only, read-only',
    '',
    '## Source counts',
    ...Object.entries(report.sourceCounts).map(([key, value]) => '- ' + key + ': ' + value.toLocaleString('en-US')),
    '',
    '## Relationship and date checks',
    ...Object.entries(report.relationshipChecks).map(([key, value]) => '- ' + key + ': ' + value.toLocaleString('en-US')),
    '',
    '## Payment modes',
    ...paymentModeSummary.map(item => '- ' + [item.id, item.description, item.shortName, item.active].filter(Boolean).join(' | ')),
    '',
    '## Gender lookup',
    ...genderSummary.map(item => '- ' + [item.id, item.description].filter(Boolean).join(' | ')),
    '',
    '## Attendance type lookup',
    ...attendanceTypeLookup.map(item => '- ' + [item.id, item.description, item.extra].filter(Boolean).join(' | ')),
    '',
    '## OPD / IPD lookup',
    ...opdIpdLookup.map(item => '- ' + [item.id, item.description, item.extra].filter(Boolean).join(' | ')),
    '',
    '## Attendance status lookup',
    ...attendanceStatusLookup.map(item => '- ' + [item.id, item.description, item.extra].filter(Boolean).join(' | ')),
    '',
    '## Attendance card reconciliation',
    '- Archived card rows: ' + (attendanceCards.archivedRows ?? 0),
    '- Distinct attendance IDs: ' + attendanceCardUniqueAttendance,
    '- Rows without attendance ID: ' + attendanceCardMissingAttendance,
    '- Rows with future end date: ' + attendanceCardEndDateFuture,
    '- Payment mode profile: ' + JSON.stringify(attendanceCardPaymentModes),
    '',
    '## Ward lookup candidates',
    ...wardLookupProfiles.map(table => '- dbo.' + table.table + ': ' + table.archivedRows + ' rows; ' + JSON.stringify(table.values) + (table.valuesTruncated ? ' (first 100 only)' : '')),
    '',
    '## Attendance categorical profiles',
    ...attendanceProfiles.map(profile => '- ' + profile.field + ': ' + profile.distinctValues + ' distinct; ' + profile.missingRows + ' missing; ' + (profile.valuesSuppressed ? 'values suppressed (high cardinality)' : JSON.stringify(profile.values))),
    '',
    '## Candidate lookup tables',
    ...lookupProfiles.map(table => '- dbo.' + table.table + ': ' + table.archivedRows + ' rows; columns: ' + table.columns.join(', ')),
    '',
    '## Target constraints',
    '- Patient requires a real registeredBy user; no synthetic user IDs.',
    '- Attendance requires a real createdBy user and reviewed enum mappings.',
    '- No target attendance end-date field; preserve original End_Dt in provenance.',
    '- No dedicated PatientCard model; retain card history pending approved design.',
    '- Existing target patient matching and insurer matching are deliberately not assessed in this archive-only report.',
    '',
    '## Safety',
    ...report.safety.map(item => '- ' + item),
    '',
  ].join('\n');
  await writeFile(base + '.md', lines, 'utf8');
  console.log('LEGACY PATIENT / ATTENDANCE MIGRATION PLAN COMPLETE');
  console.log(JSON.stringify(report, null, 2));
  console.log('Markdown report: ' + path.relative(process.cwd(), base + '.md'));
  console.log('JSON report: ' + path.relative(process.cwd(), base + '.json'));
}

main().catch(error => {
  console.error('Legacy patient/attendance migration plan failed:', error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
