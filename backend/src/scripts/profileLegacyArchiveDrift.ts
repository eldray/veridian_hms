import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sql from 'mssql';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

type SourceTable = { schemaName: string; tableName: string };
type ArchiveState = {
  sourceSchema: string;
  sourceTable: string;
  expectedCount: bigint | null;
  archivedCount: bigint;
  status: string;
};

type DriftStatus =
  | 'UNCHANGED'
  | 'INCREASED'
  | 'DECREASED'
  | 'ARCHIVE_MISMATCH'
  | 'ARCHIVE_INCOMPLETE'
  | 'NOT_ARCHIVED'
  | 'SOURCE_TABLE_MISSING';

const quote = (identifier: string) => `[${identifier.replace(/]/g, ']]')}]`;
const qualified = (schema: string, table: string) => `${quote(schema)}.${quote(table)}`;

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatCount(value: bigint | null): string {
  return value === null ? '—' : value.toLocaleString('en-US');
}

async function main() {
  const server = env('LEGACY_SQLSERVER_SERVER');
  const database = env('LEGACY_SQLSERVER_DATABASE');
  const schemaFilter = process.env.LEGACY_SQLSERVER_SCHEMA || null;
  const runKeyArg = process.argv.find(value => value.startsWith('--run-key='));
  const runKey = runKeyArg?.slice('--run-key='.length) || 'hospitalbooks-full-archive-2026-12-10';

  const pool = await sql.connect({
    server,
    port: Number(process.env.LEGACY_SQLSERVER_PORT || 1433),
    user: env('LEGACY_SQLSERVER_USER'),
    password: env('LEGACY_SQLSERVER_PASSWORD'),
    database,
    options: {
      encrypt: (process.env.LEGACY_SQLSERVER_ENCRYPT || 'false').toLowerCase() === 'true',
      trustServerCertificate: (process.env.LEGACY_SQLSERVER_TRUST_CERT || 'true').toLowerCase() === 'true',
    },
    connectionTimeout: 30000,
    requestTimeout: 120000,
  });

  try {
    console.log(`READ-ONLY LEGACY ARCHIVE DRIFT PROFILE: ${server}/${database}`);
    console.log(`Comparing current source tables with archive run: ${runKey}`);
    console.log('Exact source COUNT_BIG(*) values; archive database is read-only.');

    const run = await prisma.legacyArchiveRun.findUnique({
      where: {
        sourceSystem_sourceDatabase_runKey: {
          sourceSystem: 'sqlserver',
          sourceDatabase: database,
          runKey,
        },
      },
      select: { id: true, runKey: true, status: true, startedAt: true, completedAt: true },
    });

    if (!run) {
      throw new Error(
        `Archive run "${runKey}" was not found for sqlserver/${database}. Pass the correct --run-key=...; no archive records were created.`,
      );
    }

    const metadata = await pool.request()
      .input('schemaName', sql.NVarChar(128), schemaFilter)
      .query<SourceTable>(`
        SELECT s.name AS schemaName, t.name AS tableName
        FROM sys.tables t
        INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
        WHERE t.is_ms_shipped = 0 AND (@schemaName IS NULL OR s.name = @schemaName)
        ORDER BY s.name, t.name;
      `);

    const archivedStates = await prisma.legacyArchiveTable.findMany({
      where: {
        runId: run.id,
        ...(schemaFilter ? { sourceSchema: schemaFilter } : {}),
      },
      select: {
        sourceSchema: true,
        sourceTable: true,
        expectedCount: true,
        archivedCount: true,
        status: true,
      },
    }) as ArchiveState[];

    const archiveByTable = new Map(
      archivedStates.map(state => [`${state.sourceSchema}.${state.sourceTable}`, state]),
    );

    const results: Array<{
      schema: string;
      table: string;
      sourceCount: bigint;
      expectedCount: bigint | null;
      archivedCount: bigint | null;
      archiveState: string;
      status: DriftStatus;
      deltaFromArchive: bigint | null;
      archiveMetadataConsistent: boolean | null;
    }> = [];

    let sourceTotal = 0n;
    for (const table of metadata.recordset) {
      const key = `${table.schemaName}.${table.tableName}`;
      const countResult = await pool.request().query<{ total: string }>(
        `SELECT COUNT_BIG(*) AS total FROM ${qualified(table.schemaName, table.tableName)};`,
      );
      const sourceCount = BigInt(countResult.recordset[0].total);
      sourceTotal += sourceCount;
      const archived = archiveByTable.get(key);

      let status: DriftStatus;
      let expectedCount: bigint | null = null;
      let archivedCount: bigint | null = null;
      let archiveState = 'missing';
      let deltaFromArchive: bigint | null = null;
      let archiveMetadataConsistent: boolean | null = null;

      if (!archived) {
        status = 'NOT_ARCHIVED';
      } else {
        expectedCount = archived.expectedCount;
        archivedCount = archived.archivedCount;
        archiveState = archived.status;
        deltaFromArchive = sourceCount - archived.archivedCount;
        archiveMetadataConsistent =
          archived.expectedCount !== null && archived.expectedCount === archived.archivedCount;

        if (archived.status !== 'completed') {
          status = 'ARCHIVE_INCOMPLETE';
        } else if (!archiveMetadataConsistent) {
          status = 'ARCHIVE_MISMATCH';
        } else if (sourceCount > archived.archivedCount) {
          status = 'INCREASED';
        } else if (sourceCount < archived.archivedCount) {
          status = 'DECREASED';
        } else {
          status = 'UNCHANGED';
        }
      }

      results.push({
        schema: table.schemaName,
        table: table.tableName,
        sourceCount,
        expectedCount,
        archivedCount,
        archiveState,
        status,
        deltaFromArchive,
        archiveMetadataConsistent,
      });
      console.log(
        `${status} ${key}: source=${sourceCount.toString()} archived=${archivedCount?.toString() ?? 'none'}`,
      );
    }

    const sourceTableKeys = new Set(results.map(item => `${item.schema}.${item.table}`));
    for (const archived of archivedStates) {
      const key = `${archived.sourceSchema}.${archived.sourceTable}`;
      if (!sourceTableKeys.has(key)) {
        results.push({
          schema: archived.sourceSchema,
          table: archived.sourceTable,
          sourceCount: 0n,
          expectedCount: archived.expectedCount,
          archivedCount: archived.archivedCount,
          archiveState: archived.status,
          status: 'SOURCE_TABLE_MISSING',
          deltaFromArchive: null,
          archiveMetadataConsistent:
            archived.expectedCount !== null && archived.expectedCount === archived.archivedCount,
        });
      }
    }

    const statuses: DriftStatus[] = [
      'UNCHANGED',
      'INCREASED',
      'DECREASED',
      'ARCHIVE_MISMATCH',
      'ARCHIVE_INCOMPLETE',
      'NOT_ARCHIVED',
      'SOURCE_TABLE_MISSING',
    ];
    const summary = Object.fromEntries(
      statuses.map(status => [status, results.filter(item => item.status === status).length]),
    ) as Record<DriftStatus, number>;

    const report = {
      generatedAt: new Date().toISOString(),
      source: { server, database, schema: schemaFilter || 'all user schemas' },
      archiveRun: {
        runKey: run.runKey,
        status: run.status,
        startedAt: run.startedAt.toISOString(),
        completedAt: run.completedAt?.toISOString() ?? null,
      },
      mode: 'read-only archive drift profiling',
      safety: 'No source rows were exported. No archive runs, archive tables, archive rows, or operational HMS records were created or modified.',
      summary: {
        sourceTables: metadata.recordset.length,
        archiveTableEntries: archivedStates.length,
        exactCurrentSourceRows: sourceTotal.toString(),
        ...summary,
      },
      tables: results.map(item => ({
        ...item,
        sourceCount: item.sourceCount.toString(),
        expectedCount: item.expectedCount?.toString() ?? null,
        archivedCount: item.archivedCount?.toString() ?? null,
        deltaFromArchive: item.deltaFromArchive?.toString() ?? null,
      })),
    };

    const outputDir = path.resolve(process.cwd(), 'tmp');
    await mkdir(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const jsonPath = path.join(outputDir, `legacy-archive-drift-${stamp}.json`);
    const mdPath = path.join(outputDir, `legacy-archive-drift-${stamp}.md`);
    await writeFile(jsonPath, JSON.stringify(report, null, 2), 'utf8');

    const markdown = [
      '# Legacy archive drift profile',
      '',
      `- Source: ${server}/${database} (${schemaFilter || 'all user schemas'})`,
      `- Archive run: ${run.runKey}`,
      `- Archive run status: ${run.status}`,
      `- Generated: ${report.generatedAt}`,
      '- Mode: read-only; exact current source counts compared with archived counts.',
      '',
      '## Summary',
      '',
      '| Measure | Result |',
      '|---|---:|',
      `| Current source tables | ${metadata.recordset.length.toLocaleString('en-US')} |`,
      `| Archive table entries | ${archivedStates.length.toLocaleString('en-US')} |`,
      `| Exact current source rows | ${sourceTotal.toLocaleString('en-US')} |`,
      ...statuses.map(status => `| ${status} | ${summary[status].toLocaleString('en-US')} |`),
      '',
      '## Table-by-table comparison',
      '',
      '| Table | Current source | Original expected | Archived | Difference | Archive state | Classification |',
      '|---|---:|---:|---:|---:|---|---|',
      ...results.map(item =>
        `| ${item.schema}.${item.table} | ${formatCount(item.sourceCount)} | ${formatCount(item.expectedCount)} | ${formatCount(item.archivedCount)} | ${item.deltaFromArchive === null ? '—' : item.deltaFromArchive.toLocaleString('en-US')} | ${item.archiveState} | ${item.status} |`,
      ),
      '',
      '## Interpretation',
      '',
      '- INCREASED and DECREASED compare the exact current source count with the archived row count.',
      '- UNCHANGED means the current source count equals the archived count and the archived expected count agrees with the archived count.',
      '- ARCHIVE_MISMATCH means the archive metadata expected count does not agree with the archived count.',
      '- ARCHIVE_INCOMPLETE means the archived table state is not completed.',
      '- NOT_ARCHIVED means the selected archive run has no entry for a current source table.',
      '- SOURCE_TABLE_MISSING means the selected archive run contains a table not found in the current source schema selection.',
      '- Count drift identifies row-count changes only; it does not identify updates to existing rows or prove record-level equivalence.',
      '- No source row values are read or exported. This report does not create or modify archive or operational records.',
      '',
    ].join('\n');
    await writeFile(mdPath, markdown, 'utf8');

    console.log('');
    console.log('LEGACY ARCHIVE DRIFT PROFILE COMPLETE');
    console.log(`Archive run: ${run.runKey} (${run.status})`);
    console.log(`Source tables: ${metadata.recordset.length}`);
    console.log(`Exact current source rows: ${sourceTotal.toLocaleString('en-US')}`);
    for (const status of statuses) console.log(`${status}: ${summary[status]}`);
    console.log(`JSON report: ${path.relative(process.cwd(), jsonPath)}`);
    console.log(`Markdown report: ${path.relative(process.cwd(), mdPath)}`);
    console.log('READ-ONLY: no source, archive, or operational Veridian records were modified.');
  } finally {
    await pool.close();
  }
}

main()
  .catch(error => {
    console.error('Legacy archive drift profiling failed:', errorMessage(error));
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
