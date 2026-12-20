import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sql from 'mssql';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const RUN_KEY = process.argv.find(v => v.startsWith('--run-key='))?.slice('--run-key='.length) ||
  'hospitalbooks-full-archive-2026-12-10';
const CUTOFF = '2026-12-10';
const TARGETS = [
  { schema: 'dbo', table: 'Attendance', pk: 'Attendance_ID' },
  { schema: 'dbo', table: 'Attendance_Visits', pk: 'Visit_ID' },
  { schema: 'dbo', table: 'AttendanceCards', pk: 'Attendance_ID' },
  { schema: 'dbo', table: 'Attendance_Diagnosis', pk: 'ID' },
] as const;

type Row = Record<string, unknown>;
type DateColumn = { name: string; typeName: string };
const quote = (v: string) => '[' + v.replace(/]/g, ']]') + ']';
const canonical = (v: unknown): string => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v as object).sort().map(k =>
    JSON.stringify(k) + ':' + canonical((v as Record<string, unknown>)[k])
  ).join(',') + '}';
};
const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error('Missing environment variable ' + name);
  return value;
};

function dateBucket(value: unknown): 'before' | 'on' | 'after' | 'null' | 'invalid' {
  if (value === null || value === undefined) return 'null';
  const d = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(d.getTime())) return 'invalid';
  const day = d.toISOString().slice(0, 10);
  return day < CUTOFF ? 'before' : day === CUTOFF ? 'on' : 'after';
}

function summarizeDates(rows: Row[], columns: DateColumn[]) {
  return columns.map(column => {
    const counts = { before: 0, on: 0, after: 0, null: 0, invalid: 0 };
    let minDate: string | null = null;
    let maxDate: string | null = null;
    for (const row of rows) {
      const value = row[column.name];
      const bucket = dateBucket(value);
      counts[bucket]++;
      if (bucket !== 'null' && bucket !== 'invalid') {
        const d = (value instanceof Date ? value : new Date(String(value))).toISOString().slice(0, 10);
        if (minDate === null || d < minDate) minDate = d;
        if (maxDate === null || d > maxDate) maxDate = d;
      }
    }
    return { column: column.name, sqlType: column.typeName, rows: rows.length, ...counts, minDate, maxDate };
  });
}

async function main() {
  const server = required('LEGACY_SQLSERVER_SERVER');
  const database = required('LEGACY_SQLSERVER_DATABASE');
  const pool = await sql.connect({
    server, database, port: Number(process.env.LEGACY_SQLSERVER_PORT || 1433),
    user: required('LEGACY_SQLSERVER_USER'), password: required('LEGACY_SQLSERVER_PASSWORD'),
    options: {
      encrypt: (process.env.LEGACY_SQLSERVER_ENCRYPT || 'false').toLowerCase() === 'true',
      trustServerCertificate: (process.env.LEGACY_SQLSERVER_TRUST_CERT || 'true').toLowerCase() === 'true',
    },
    connectionTimeout: 30000, requestTimeout: 180000,
  });

  try {
    const run = await prisma.legacyArchiveRun.findUnique({
      where: { sourceSystem_sourceDatabase_runKey: { sourceSystem: 'sqlserver', sourceDatabase: database, runKey: RUN_KEY } },
      select: { id: true, runKey: true, status: true },
    });
    if (!run) throw new Error('Archive run not found: ' + RUN_KEY);

    const archiveKeySets = new Map<string, Set<string>>();
    const sourceOnlyRows = new Map<string, Row[]>();
    const tableReports: Row[] = [];

    for (const target of TARGETS) {
      const state = await prisma.legacyArchiveTable.findUnique({
        where: { runId_sourceSchema_sourceTable: { runId: run.id, sourceSchema: target.schema, sourceTable: target.table } },
        select: { id: true, status: true },
      });
      if (!state) throw new Error('Archive table missing: ' + target.schema + '.' + target.table);

      const archived = await prisma.legacyArchiveRow.findMany({
        where: { tableId: state.id }, select: { sourcePrimaryKey: true },
      });
      const archivedKeys = new Set(archived.flatMap(r => {
        if (!r.sourcePrimaryKey) return [];
        try { return [canonical(JSON.parse(r.sourcePrimaryKey))]; } catch { return []; }
      }));
      archiveKeySets.set(target.table, archivedKeys);

      const metadata = await pool.request()
        .input('schemaName', sql.NVarChar(128), target.schema)
        .input('tableName', sql.NVarChar(128), target.table)
        .query<DateColumn>(`
          SELECT c.name, ty.name AS typeName
          FROM sys.columns c
          JOIN sys.tables t ON t.object_id=c.object_id
          JOIN sys.schemas s ON s.schema_id=t.schema_id
          JOIN sys.types ty ON ty.user_type_id=c.user_type_id
          WHERE s.name=@schemaName AND t.name=@tableName
            AND ty.name IN ('date','datetime','datetime2','smalldatetime','datetimeoffset')
          ORDER BY c.column_id;
        `);
      const dateColumns = metadata.recordset;
      const selectColumns = [target.pk, ...dateColumns.map(c => c.name)];
      if (target.table === 'Attendance_Diagnosis') selectColumns.push('Attendance_ID');
      const source = await pool.request().query<Row>(
        'SELECT ' + [...new Set(selectColumns)].map(quote).join(', ') +
        ' FROM ' + quote(target.schema) + '.' + quote(target.table) + ';'
      );
      const missing = source.recordset.filter(row =>
        !archivedKeys.has(canonical({ [target.pk]: row[target.pk] }))
      );
      sourceOnlyRows.set(target.table, missing);
      tableReports.push({
        table: target.schema + '.' + target.table,
        sourceRows: source.recordset.length,
        archivedRows: archived.length,
        sourceOnlyRows: missing.length,
        dateColumns: dateColumns.map(c => c.name),
        sourceOnlyDateProfiles: summarizeDates(missing, dateColumns),
      });
    }

    const diagnosisMissing = sourceOnlyRows.get('Attendance_Diagnosis') || [];
    const missingAttendanceKeys = new Set(
      (sourceOnlyRows.get('Attendance') || []).map(r => canonical({ Attendance_ID: r.Attendance_ID }))
    );
    const archivedAttendanceKeys = archiveKeySets.get('Attendance') || new Set<string>();
    let linkedToMissingAttendance = 0;
    let linkedToArchivedAttendance = 0;
    let linkedToOtherCurrentAttendance = 0;
    let nullAttendanceLink = 0;
    const diagnosisMissingParentRows: Row[] = [];
    const diagnosisArchivedParentRows: Row[] = [];

    for (const row of diagnosisMissing) {
      const link = row.Attendance_ID;
      if (link === null || link === undefined) { nullAttendanceLink++; continue; }
      const key = canonical({ Attendance_ID: link });
      if (missingAttendanceKeys.has(key)) {
        linkedToMissingAttendance++;
        diagnosisMissingParentRows.push(row);
      } else if (archivedAttendanceKeys.has(key)) {
        linkedToArchivedAttendance++;
        diagnosisArchivedParentRows.push(row);
      } else {
        linkedToOtherCurrentAttendance++;
      }
    }

    const diagnosisDateColumns = tableReports.find(r => r.table === 'dbo.Attendance_Diagnosis')?.dateColumns as string[];
    const diagnosisColumnMetadata = await pool.request().query<DateColumn>(`
      SELECT c.name, ty.name AS typeName
      FROM sys.columns c JOIN sys.tables t ON t.object_id=c.object_id
      JOIN sys.schemas s ON s.schema_id=t.schema_id
      JOIN sys.types ty ON ty.user_type_id=c.user_type_id
      WHERE s.name='dbo' AND t.name='Attendance_Diagnosis'
        AND ty.name IN ('date','datetime','datetime2','smalldatetime','datetimeoffset')
      ORDER BY c.column_id;
    `);

    const report = {
      generatedAt: new Date().toISOString(),
      source: server + '/' + database,
      archiveRun: RUN_KEY,
      archiveStatus: run.status,
      cutoffDate: CUTOFF,
      mode: 'read-only; source-only primary-key rows profiled by SQL date columns; aggregate output only',
      tables: tableReports,
      diagnosisParentRelationship: {
        linkColumn: 'Attendance_ID',
        linkConfirmedByDeclaredForeignKey: true,
        missingDiagnosisRows: diagnosisMissing.length,
        linkedToSourceOnlyAttendance: linkedToMissingAttendance,
        linkedToArchivedAttendance: linkedToArchivedAttendance,
        linkedToOtherCurrentAttendance: linkedToOtherCurrentAttendance,
        nullAttendanceLink: nullAttendanceLink,
        missingDiagnosisRowsLinkedToMissingAttendanceDateProfile:
          summarizeDates(diagnosisMissingParentRows, diagnosisColumnMetadata.recordset),
        missingDiagnosisRowsLinkedToArchivedAttendanceDateProfile:
          summarizeDates(diagnosisArchivedParentRows, diagnosisColumnMetadata.recordset),
      },
      interpretation: {
        before: 'Date value earlier than 2026-12-10.',
        on: 'Date value falls on 2026-12-10.',
        after: 'Date value later than 2026-12-10.',
        caution: 'A record date after the archive date supports post-archive creation only if that column genuinely records creation. Clinical/service dates may be earlier than record creation. Column names and distributions do not independently prove when a row was inserted.',
      },
      privacy: 'Only aggregate counts, date-column names, SQL types, and minimum/maximum dates are exported. No primary keys, patient identifiers, or clinical values are exported.',
      safety: 'Read-only. No source SQL Server rows, archive rows, or operational Veridian records were modified.',
    };

    const outputDir = path.resolve(process.cwd(), 'tmp');
    await mkdir(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const base = path.join(outputDir, 'legacy-attendance-archive-gap-dates-' + stamp);
    await writeFile(base + '.json', JSON.stringify(report, null, 2), 'utf8');

    const lines = [
      '# Legacy attendance archive gap date profile', '',
      '- Source: ' + report.source,
      '- Archive run: ' + RUN_KEY + ' (' + run.status + ')',
      '- Generated: ' + report.generatedAt,
      '- Cutoff date: ' + CUTOFF,
      '- Mode: read-only; aggregate date profiles only.', '',
      '## Source-only rows by table', '',
      '| Table | Source rows | Archived rows | Source-only rows | Date column | SQL type | Before cutoff | On cutoff | After cutoff | Null | Invalid | Min date | Max date |',
      '|---|---:|---:|---:|---|---|---:|---:|---:|---:|---:|---|---|',
      ...tableReports.flatMap(t => {
        const profiles = t.sourceOnlyDateProfiles as Row[];
        if (!profiles.length) return ['| ' + t.table + ' | ' + t.sourceRows + ' | ' + t.archivedRows + ' | ' + t.sourceOnlyRows + ' | — | — | — | — | — | — | — | — | — |'];
        return profiles.map(p => '| ' + t.table + ' | ' + t.sourceRows + ' | ' + t.archivedRows + ' | ' + t.sourceOnlyRows +
          ' | ' + p.column + ' | ' + p.sqlType + ' | ' + p.before + ' | ' + p.on + ' | ' + p.after +
          ' | ' + p.null + ' | ' + p.invalid + ' | ' + (p.minDate ?? '—') + ' | ' + (p.maxDate ?? '—') + ' |');
      }),
      '', '## Missing diagnosis rows by parent attendance', '',
      '- Missing diagnosis rows: ' + diagnosisMissing.length,
      '- Linked to source-only Attendance rows: ' + linkedToMissingAttendance,
      '- Linked to archived Attendance rows: ' + linkedToArchivedAttendance,
      '- Linked to other current Attendance rows: ' + linkedToOtherCurrentAttendance,
      '- Null Attendance_ID: ' + nullAttendanceLink,
      '', '### Date profile: diagnoses linked to source-only attendance', '',
      '| Date column | SQL type | Rows | Before | On | After | Null | Invalid | Min date | Max date |',
      '|---|---|---:|---:|---:|---:|---:|---:|---|---|',
      ...summarizeDates(diagnosisMissingParentRows, diagnosisColumnMetadata.recordset).map(p =>
        '| ' + p.column + ' | ' + p.sqlType + ' | ' + p.rows + ' | ' + p.before + ' | ' + p.on + ' | ' + p.after +
        ' | ' + p.null + ' | ' + p.invalid + ' | ' + (p.minDate ?? '—') + ' | ' + (p.maxDate ?? '—') + ' |'),
      '', '### Date profile: diagnoses linked to archived attendance', '',
      '| Date column | SQL type | Rows | Before | On | After | Null | Invalid | Min date | Max date |',
      '|---|---|---:|---:|---:|---:|---:|---:|---|---|',
      ...summarizeDates(diagnosisArchivedParentRows, diagnosisColumnMetadata.recordset).map(p =>
        '| ' + p.column + ' | ' + p.sqlType + ' | ' + p.rows + ' | ' + p.before + ' | ' + p.on + ' | ' + p.after +
        ' | ' + p.null + ' | ' + p.invalid + ' | ' + (p.minDate ?? '—') + ' | ' + (p.maxDate ?? '—') + ' |'),
      '', '## Interpretation caution', '',
      'A date after 2026-12-10 proves post-archive creation only if the column is a genuine creation timestamp. Clinical/service dates may precede row insertion. Inspect column meaning before drawing a conclusion.',
      '', 'No identifiers or clinical values are exported. No database records are modified.', '',
    ];
    await writeFile(base + '.md', lines.join('\n'), 'utf8');
    console.log('ATTENDANCE ARCHIVE GAP DATE PROFILE COMPLETE');
    console.log(JSON.stringify(report, null, 2));
    console.log('Markdown report: ' + path.relative(process.cwd(), base + '.md'));
    console.log('JSON report: ' + path.relative(process.cwd(), base + '.json'));
  } finally {
    await pool.close();
  }
}

main().catch(error => {
  console.error('Attendance archive gap date profile failed:', error);
  process.exitCode = 1;
}).finally(async () => prisma.$disconnect());
