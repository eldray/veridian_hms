import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sql from 'mssql';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const TABLES = [
  { schema: 'dbo', table: 'Attendance', pk: 'Attendance_ID' },
  { schema: 'dbo', table: 'Attendance_Visits', pk: 'Visit_ID' },
  { schema: 'dbo', table: 'AttendanceCards', pk: 'Attendance_ID' },
  { schema: 'dbo', table: 'Attendance_Diagnosis', pk: 'ID' },
] as const;
const q = (v: string) => '[' + v.replace(/]/g, ']]') + ']';
const canon = (v: unknown): string => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  return '{' + Object.keys(v as object).sort().map(k =>
    JSON.stringify(k) + ':' + canon((v as Record<string, unknown>)[k])
  ).join(',') + '}';
};
const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error('Missing environment variable ' + name);
  return value;
};
async function main() {
  const server = required('LEGACY_SQLSERVER_SERVER');
  const database = required('LEGACY_SQLSERVER_DATABASE');
  const runKey = process.argv.find(v => v.startsWith('--run-key='))?.split('=').slice(1).join('=') ||
    'hospitalbooks-full-archive-2026-12-10';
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
      where: { sourceSystem_sourceDatabase_runKey: { sourceSystem: 'sqlserver', sourceDatabase: database, runKey } },
      select: { id: true, runKey: true, status: true },
    });
    if (!run) throw new Error('Archive run not found: ' + runKey);

    const missing = new Map<string, Set<string>>();
    const summaries: Array<Record<string, unknown>> = [];
    for (const t of TABLES) {
      const state = await prisma.legacyArchiveTable.findUnique({
        where: { runId_sourceSchema_sourceTable: { runId: run.id, sourceSchema: t.schema, sourceTable: t.table } },
        select: { id: true, status: true },
      });
      if (!state) throw new Error('Archive table missing: ' + t.table);
      const archived = await prisma.legacyArchiveRow.findMany({
        where: { tableId: state.id }, select: { sourcePrimaryKey: true },
      });
      const archivedKeys = new Set(archived.flatMap(r => {
        if (!r.sourcePrimaryKey) return [];
        try { return [canon(JSON.parse(r.sourcePrimaryKey))]; } catch { return []; }
      }));
      const source = await pool.request().query<Record<string, unknown>>(
        'SELECT ' + q(t.pk) + ' AS [__pk] FROM ' + q(t.schema) + '.' + q(t.table)
      );
      const sourceKeys = new Set(source.recordset.map(r => canon({ [t.pk]: r.__pk })));
      const sourceOnly = new Set([...sourceKeys].filter(k => !archivedKeys.has(k)));
      missing.set(t.table, sourceOnly);
      summaries.push({
        table: t.schema + '.' + t.table,
        sourceRows: source.recordset.length,
        archivedRows: archived.length,
        sourceOnlyKeys: sourceOnly.size,
        archiveOnlyKeys: [...archivedKeys].filter(k => !sourceKeys.has(k)).length,
      });
    }

    const att = missing.get('Attendance')!;
    const visits = missing.get('Attendance_Visits')!;
    const cards = missing.get('AttendanceCards')!;
    const allThree = [...att].filter(k => visits.has(k) && cards.has(k)).length;
    const attendanceUnion = new Set([...att, ...visits, ...cards]).size;
    const attendanceIntersection = [...att].filter(k => visits.has(k) && cards.has(k)).filter(k => att.has(k)).length;

    const fkMeta = await pool.request().query<{ columnName: string; referencedColumn: string }>(`
      SELECT pc.name AS columnName, rc.name AS referencedColumn
      FROM sys.foreign_key_columns fkc
      JOIN sys.tables pt ON pt.object_id=fkc.parent_object_id
      JOIN sys.schemas ps ON ps.schema_id=pt.schema_id
      JOIN sys.columns pc ON pc.object_id=pt.object_id AND pc.column_id=fkc.parent_column_id
      JOIN sys.tables rt ON rt.object_id=fkc.referenced_object_id
      JOIN sys.schemas rs ON rs.schema_id=rt.schema_id
      JOIN sys.columns rc ON rc.object_id=rt.object_id AND rc.column_id=fkc.referenced_column_id
      WHERE ps.name='dbo' AND pt.name='Attendance_Diagnosis'
        AND rs.name='dbo' AND rt.name='Attendance';
    `);
    const diagnosisLinkColumn = fkMeta.recordset[0]?.columnName ||
      (await pool.request().query<{ name: string }>(`
        SELECT name FROM sys.columns
        WHERE object_id=OBJECT_ID('dbo.Attendance_Diagnosis')
          AND name IN ('Attendance_ID','AttendanceId','AttendanceID')
        ORDER BY CASE name WHEN 'Attendance_ID' THEN 0 ELSE 1 END;
      `)).recordset[0]?.name || null;

    let diagnosisMissingLinkedToMissingAttendance: number | null = null;
    let diagnosisMissingLinkedToExistingAttendance: number | null = null;
    let diagnosisMissingWithNullLink: number | null = null;
    let diagnosisLinkColumnConfirmedByFk = fkMeta.recordset.length > 0;
    if (diagnosisLinkColumn) {
      const diagnosisTable = TABLES.find(t => t.table === 'Attendance_Diagnosis')!;
      const state = await prisma.legacyArchiveTable.findUnique({
        where: { runId_sourceSchema_sourceTable: { runId: run.id, sourceSchema: 'dbo', sourceTable: 'Attendance_Diagnosis' } },
        select: { id: true },
      });
      const archived = await prisma.legacyArchiveRow.findMany({
        where: { tableId: state!.id }, select: { sourcePrimaryKey: true },
      });
      const archiveKeys = new Set(archived.flatMap(r => {
        if (!r.sourcePrimaryKey) return [];
        try { return [canon(JSON.parse(r.sourcePrimaryKey))]; } catch { return []; }
      }));
      const rows = await pool.request().query<Record<string, unknown>>(
        'SELECT [ID] AS [__pk], ' + q(diagnosisLinkColumn) + ' AS [__attendance] FROM [dbo].[Attendance_Diagnosis]'
      );
      let linkedMissing = 0, linkedExisting = 0, nullLink = 0;
      const attendanceSource = await pool.request().query<Record<string, unknown>>(
        'SELECT [Attendance_ID] AS [__pk] FROM [dbo].[Attendance]'
      );
      const currentAttendance = new Set(attendanceSource.recordset.map(r => canon({ Attendance_ID: r.__pk })));
      for (const row of rows.recordset) {
        if (archiveKeys.has(canon({ ID: row.__pk }))) continue;
        if (row.__attendance === null || row.__attendance === undefined) { nullLink++; continue; }
        const key = canon({ Attendance_ID: row.__attendance });
        if (att.has(key)) linkedMissing++;
        else if (currentAttendance.has(key)) linkedExisting++;
      }
      diagnosisMissingLinkedToMissingAttendance = linkedMissing;
      diagnosisMissingLinkedToExistingAttendance = linkedExisting;
      diagnosisMissingWithNullLink = nullLink;
    }

    const report = {
      generatedAt: new Date().toISOString(),
      source: server + '/' + database,
      archiveRun: runKey,
      mode: 'read-only; aggregate identity-set comparison only',
      attendanceMissingKeyOverlap: {
        attendanceAndVisitsAndCardsIntersection: allThree,
        unionAcrossThreeTables: attendanceUnion,
        identicalMissingSetsAcrossAllThree: allThree === att.size && allThree === visits.size && allThree === cards.size,
      },
      diagnosisRelationship: {
        diagnosisAttendanceLinkColumn: diagnosisLinkColumn,
        linkConfirmedByForeignKey: diagnosisLinkColumnConfirmedByFk,
        missingDiagnosisRowsLinkedToMissingAttendance: diagnosisMissingLinkedToMissingAttendance,
        missingDiagnosisRowsLinkedToExistingAttendance: diagnosisMissingLinkedToExistingAttendance,
        missingDiagnosisRowsWithNullAttendanceLink: diagnosisMissingWithNullLink,
      },
      tables: summaries,
      privacy: 'Only aggregate counts and schema column names are reported. No source identifiers or patient/clinical values are exported.',
      safety: 'No source SQL Server rows, archive rows, or operational Veridian records were modified.',
    };
    const dir = path.resolve(process.cwd(), 'tmp');
    await mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const base = path.join(dir, 'legacy-attendance-gap-relationship-' + stamp);
    await writeFile(base + '.json', JSON.stringify(report, null, 2), 'utf8');
    const md = [
      '# Legacy attendance archive gap relationship profile', '',
      '- Source: ' + report.source,
      '- Archive run: ' + runKey,
      '- Generated: ' + report.generatedAt,
      '- Mode: read-only; aggregate identity-set comparison only.', '',
      '## Attendance identity overlap', '',
      '- Missing keys common to Attendance, Attendance_Visits, and AttendanceCards: ' + allThree,
      '- Union of missing keys across the three tables: ' + attendanceUnion,
      '- Identical missing sets across all three: ' + (allThree === att.size && allThree === visits.size && allThree === cards.size),
      '', '## Diagnosis relationship', '',
      '- Attendance link column: ' + (diagnosisLinkColumn || 'not identified'),
      '- Link confirmed by declared foreign key: ' + diagnosisLinkColumnConfirmedByFk,
      '- Missing diagnosis rows linked to missing attendance: ' + (diagnosisMissingLinkedToMissingAttendance ?? 'not determined'),
      '- Missing diagnosis rows linked to existing attendance: ' + (diagnosisMissingLinkedToExistingAttendance ?? 'not determined'),
      '- Missing diagnosis rows with null attendance link: ' + (diagnosisMissingWithNullLink ?? 'not determined'),
      '', '## Table counts', '',
      '| Table | Source rows | Archived rows | Source-only keys | Archive-only keys |',
      '|---|---:|---:|---:|---:|',
      ...summaries.map(r => '| ' + r.table + ' | ' + r.sourceRows + ' | ' + r.archivedRows + ' | ' + r.sourceOnlyKeys + ' | ' + r.archiveOnlyKeys + ' |'),
      '', 'No identifiers or clinical values are exported. No database records are modified.', '',
    ].join('\n');
    await writeFile(base + '.md', md, 'utf8');
    console.log('ATTENDANCE GAP RELATIONSHIP PROFILE COMPLETE');
    console.log(JSON.stringify(report, null, 2));
    console.log('Markdown report: ' + path.relative(process.cwd(), base + '.md'));
    console.log('JSON report: ' + path.relative(process.cwd(), base + '.json'));
  } finally {
    await pool.close();
  }
}
main().catch(e => { console.error('Attendance gap relationship profile failed:', e); process.exitCode = 1; })
  .finally(async () => prisma.$disconnect());
