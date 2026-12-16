import 'dotenv/config';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sql from 'mssql';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const TARGETS = [
  { schema: 'dbo', table: 'Attendance' },
  { schema: 'dbo', table: 'Attendance_Visits' },
  { schema: 'dbo', table: 'AttendanceCards' },
  { schema: 'dbo', table: 'Attendance_Diagnosis' },
] as const;

type KeyColumn = { columnName: string; keyOrdinal: number };
const quote = (v: string) => '[' + v.replace(/]/g, ']]') + ']';
const qualified = (s: string, t: string) => quote(s) + '.' + quote(t);
const canonical = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value as object).sort()
    .map(k => JSON.stringify(k) + ':' + canonical((value as Record<string, unknown>)[k])).join(',') + '}';
};
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error('Missing required environment variable: ' + name);
  return value;
}
function fingerprint(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

async function main() {
  const server = required('LEGACY_SQLSERVER_SERVER');
  const database = required('LEGACY_SQLSERVER_DATABASE');
  const runKeyArg = process.argv.find(v => v.startsWith('--run-key='));
  const runKey = runKeyArg?.slice('--run-key='.length) || 'hospitalbooks-full-archive-2026-12-10';
  const pool = await sql.connect({
    server,
    port: Number(process.env.LEGACY_SQLSERVER_PORT || 1433),
    user: required('LEGACY_SQLSERVER_USER'),
    password: required('LEGACY_SQLSERVER_PASSWORD'),
    database,
    options: {
      encrypt: (process.env.LEGACY_SQLSERVER_ENCRYPT || 'false').toLowerCase() === 'true',
      trustServerCertificate: (process.env.LEGACY_SQLSERVER_TRUST_CERT || 'true').toLowerCase() === 'true',
    },
    connectionTimeout: 30000,
    requestTimeout: 180000,
  });

  try {
    const run = await prisma.legacyArchiveRun.findUnique({
      where: { sourceSystem_sourceDatabase_runKey: { sourceSystem: 'sqlserver', sourceDatabase: database, runKey } },
      select: { id: true, runKey: true, status: true },
    });
    if (!run) throw new Error('Archive run not found: ' + runKey);

    const results: Array<Record<string, unknown>> = [];
    console.log('READ-ONLY LEGACY ARCHIVE PRIMARY-KEY RECONCILIATION');
    console.log('Source: ' + server + '/' + database);
    console.log('Archive run: ' + runKey);
    console.log('Tables: ' + TARGETS.map(t => t.schema + '.' + t.table).join(', '));

    for (const target of TARGETS) {
      const tableName = qualified(target.schema, target.table);
      const meta = await pool.request()
        .input('schemaName', sql.NVarChar(128), target.schema)
        .input('tableName', sql.NVarChar(128), target.table)
        .query<KeyColumn>(`
          SELECT c.name AS columnName, ic.key_ordinal AS keyOrdinal
          FROM sys.tables t
          JOIN sys.schemas s ON s.schema_id=t.schema_id
          JOIN sys.indexes i ON i.object_id=t.object_id AND i.is_primary_key=1
          JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id
          JOIN sys.columns c ON c.object_id=t.object_id AND c.column_id=ic.column_id
          WHERE s.name=@schemaName AND t.name=@tableName
          ORDER BY ic.key_ordinal;
        `);
      const keyColumns = meta.recordset.map(x => x.columnName);
      const state = await prisma.legacyArchiveTable.findUnique({
        where: { runId_sourceSchema_sourceTable: { runId: run.id, sourceSchema: target.schema, sourceTable: target.table } },
        select: { id: true, status: true, hasPrimaryKey: true, primaryKey: true, expectedCount: true, archivedCount: true },
      });
      if (!state) throw new Error('Archive table entry missing: ' + target.schema + '.' + target.table);
      if (!keyColumns.length || !state.hasPrimaryKey) {
        results.push({
          table: target.schema + '.' + target.table,
          status: 'NOT_COMPARABLE_NO_PRIMARY_KEY',
          sourcePrimaryKeyColumns: keyColumns,
          archivedStatus: state.status,
        });
        continue;
      }

      const sourceRows = await pool.request().query<Record<string, string | null>>(
        'SELECT ' + keyColumns.map(k => 'CONVERT(nvarchar(max), ' + quote(k) + ') AS ' + quote(k)).join(', ') + ' FROM ' + tableName + ';'
      );
      const sourceCounts = new Map<string, number>();
      let sourceNullKeyRows = 0;
      for (const row of sourceRows.recordset) {
        if (keyColumns.some(k => row[k] === null || row[k] === undefined)) {
          sourceNullKeyRows++;
          continue;
        }
        const key = canonical(Object.fromEntries(keyColumns.map(k => [k, row[k]])));
        sourceCounts.set(key, (sourceCounts.get(key) || 0) + 1);
      }

      const archiveRows = await prisma.legacyArchiveRow.findMany({
        where: { tableId: state.id },
        select: { sourcePrimaryKey: true },
      });
      const archiveCounts = new Map<string, number>();
      let archiveNullKeyRows = 0;
      let malformedArchiveKeys = 0;
      for (const row of archiveRows) {
        if (!row.sourcePrimaryKey) {
          archiveNullKeyRows++;
          continue;
        }
        try {
          const parsed = JSON.parse(row.sourcePrimaryKey) as Record<string, unknown>;
          const key = canonical(parsed);
          archiveCounts.set(key, (archiveCounts.get(key) || 0) + 1);
        } catch {
          malformedArchiveKeys++;
        }
      }

      let matchedKeys = 0;
      let sourceOnlyKeys = 0;
      let sourceOnlyRows = 0;
      let archiveOnlyKeys = 0;
      let archiveOnlyRows = 0;
      let sourceDuplicateGroups = 0;
      let sourceDuplicateRows = 0;
      let archiveDuplicateGroups = 0;
      let archiveDuplicateRows = 0;
      for (const [key, count] of sourceCounts) {
        if (archiveCounts.has(key)) matchedKeys++;
        else { sourceOnlyKeys++; sourceOnlyRows += count; }
        if (count > 1) { sourceDuplicateGroups++; sourceDuplicateRows += count - 1; }
      }
      for (const [key, count] of archiveCounts) {
        if (!sourceCounts.has(key)) { archiveOnlyKeys++; archiveOnlyRows += count; }
        if (count > 1) { archiveDuplicateGroups++; archiveDuplicateRows += count - 1; }
      }

      const result = {
        table: target.schema + '.' + target.table,
        status: state.status === 'completed' ? 'KEYS_RECONCILED' : 'ARCHIVE_NOT_COMPLETED',
        primaryKeyColumns: keyColumns,
        sourceRows: sourceRows.recordset.length,
        archivedRows: archiveRows.length,
        sourceUniqueKeys: sourceCounts.size,
        archivedUniqueKeys: archiveCounts.size,
        matchedKeys,
        sourceOnlyKeys,
        sourceOnlyRows,
        archiveOnlyKeys,
        archiveOnlyRows,
        sourceNullKeyRows,
        archiveNullKeyRows,
        malformedArchiveKeys,
        sourceDuplicateGroups,
        sourceDuplicateExtraRows: sourceDuplicateRows,
        archiveDuplicateGroups,
        archiveDuplicateExtraRows: archiveDuplicateRows,
        archivedExpectedCount: state.expectedCount?.toString() ?? null,
        archivedCountMetadata: state.archivedCount.toString(),
        archivedStatus: state.status,
        note: 'Only primary-key values were compared in memory. No identifiers, patient details, clinical values, or payment values are written to the report.',
      };
      results.push(result);
      console.log(
        result.table + ': source=' + result.sourceRows +
        ' archived=' + result.archivedRows +
        ' matchedKeys=' + matchedKeys +
        ' sourceOnly=' + sourceOnlyKeys +
        ' archiveOnly=' + archiveOnlyKeys
      );
    }

    const report = {
      generatedAt: new Date().toISOString(),
      source: { server, database },
      archiveRun: { runKey: run.runKey, status: run.status },
      mode: 'read-only primary-key reconciliation',
      privacy: 'Reports aggregate counts only. Raw primary keys and clinical/patient values are not exported.',
      results,
    };
    const outputDir = path.resolve(process.cwd(), 'tmp');
    await mkdir(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const jsonPath = path.join(outputDir, 'legacy-archive-key-reconciliation-' + stamp + '.json');
    const mdPath = path.join(outputDir, 'legacy-archive-key-reconciliation-' + stamp + '.md');
    await writeFile(jsonPath, JSON.stringify(report, null, 2), 'utf8');
    const headers = [
      '| Table | PK columns | Source rows | Archived rows | Matched keys | Source-only keys | Archive-only keys | Null source keys | Null archive keys | Duplicate source groups | Duplicate archive groups |',
      '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    ];
    const rows = results.map(r => {
      const n = (v: unknown) => String(v ?? '—');
      return '| ' + n(r.table) + ' | ' + n(Array.isArray(r.primaryKeyColumns) ? r.primaryKeyColumns.join(', ') : '—') +
        ' | ' + n(r.sourceRows) + ' | ' + n(r.archivedRows) + ' | ' + n(r.matchedKeys) +
        ' | ' + n(r.sourceOnlyKeys) + ' | ' + n(r.archiveOnlyKeys) + ' | ' + n(r.sourceNullKeyRows) +
        ' | ' + n(r.archiveNullKeyRows) + ' | ' + n(r.sourceDuplicateGroups) + ' | ' + n(r.archiveDuplicateGroups) + ' |';
    });
    const markdown = [
      '# Legacy archive primary-key reconciliation', '',
      '- Source: ' + server + '/' + database,
      '- Archive run: ' + runKey,
      '- Generated: ' + report.generatedAt,
      '- Mode: read-only; primary-key presence compared between source and archive.',
      '', '## Results', '', ...headers, ...rows, '',
      '## Interpretation', '',
      '- Source-only keys are records currently in SQL Server with no matching archived primary key.',
      '- Archive-only keys are archived primary keys no longer present in the current SQL Server table.',
      '- Matched keys establish identity overlap only; they do not prove that row contents are unchanged.',
      '- Duplicate, null, or malformed keys require separate review.',
      '- Raw identifiers and patient/clinical/payment values are not exported.',
      '- No source, archive, or operational Veridian records are modified.', '',
    ].join('\\n');
    await writeFile(mdPath, markdown, 'utf8');
    console.log('KEY RECONCILIATION COMPLETE');
    console.log('JSON report: ' + path.relative(process.cwd(), jsonPath));
    console.log('Markdown report: ' + path.relative(process.cwd(), mdPath));
    console.log('READ-ONLY: no source, archive, or operational Veridian records were modified.');
  } finally {
    await pool.close();
  }
}

main().catch(error => {
  console.error('Legacy archive key reconciliation failed:', error);
  process.exitCode = 1;
}).finally(async () => prisma.$disconnect());
