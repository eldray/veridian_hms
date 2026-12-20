import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const DEFAULT_RUN_KEY = 'hospitalbooks-recopy-2026-12-17';

async function main() {
  const runKey = process.argv.find(value => value.startsWith('--run-key='))?.slice('--run-key='.length) || DEFAULT_RUN_KEY;
  const database = process.env.LEGACY_SQLSERVER_DATABASE;
  if (!database) throw new Error('Missing LEGACY_SQLSERVER_DATABASE');

  const run = await prisma.legacyArchiveRun.findUnique({
    where: { sourceSystem_sourceDatabase_runKey: { sourceSystem: 'sqlserver', sourceDatabase: database, runKey } },
    select: { id: true, status: true, sourceServer: true, sourceDatabase: true, runKey: true, completedAt: true },
  });
  if (!run || run.status !== 'completed') throw new Error('Completed archive run not found: ' + database + ' / ' + runKey);

  const tables = await prisma.legacyArchiveTable.findMany({
    where: { runId: run.id, sourceSchema: 'dbo', status: 'completed' },
    select: { id: true, sourceTable: true, archivedCount: true },
    orderBy: { sourceTable: 'asc' },
  });
  const candidates = tables.filter(table =>
    /(user|staff|employee|physician|doctor|operator|login|account|credential|security|password|role|menu)/i.test(table.sourceTable)
  );

  const inspected = await Promise.all(candidates.map(async table => {
    const sample = await prisma.legacyArchiveRow.findFirst({
      where: { tableId: table.id },
      select: { payload: true },
    });
    const row = (sample?.payload ?? {}) as Record<string, unknown>;
    const columns = Object.keys(row).sort();
    const sensitiveColumnNames = columns.filter(column =>
      /(password|passwd|pwd|secret|salt|hash|token|credential)/i.test(column)
    );
    return {
      table: table.sourceTable,
      archivedRows: Number(table.archivedCount),
      sampleAvailable: Boolean(sample),
      columns,
      credentialRelatedColumnNames: sensitiveColumnNames,
      note: 'Column names only. No source row values, password material, hashes, salts, or tokens are read into the report.',
    };
  }));

  const output = {
    generatedAt: new Date().toISOString(),
    archive: { sourceServer: run.sourceServer, sourceDatabase: run.sourceDatabase, runKey: run.runKey, completedAt: run.completedAt },
    mode: 'read-only archive schema inspection; reads table metadata and one archived row only to obtain column names',
    tableCount: tables.length,
    candidateCount: candidates.length,
    candidates: inspected,
    targetAuthentication: {
      userPasswordStorageField: 'User.password',
      passwordVerification: 'bcryptjs.compare',
      passwordHashing: 'bcryptjs.hash using configured bcrypt rounds',
      loginRejectsInactiveAccounts: true,
      legacyPasswordCompatibility: 'Not yet implemented. Do not copy source credential fields until the source algorithm and encoding are positively identified and a controlled migration path is tested.',
    },
    safety: [
      'Reads only the completed copied archive snapshot; does not connect to the HospitalBooks SQL Server.',
      'Reads no legacy credential values. It inspects column names from one archived row per candidate table.',
      'Does not export password values, password hashes, salts, tokens, or secrets.',
      'Does not read or modify target User records.',
      'No records are created, updated, merged, or deleted.',
    ],
  };

  const outputDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outputDir, { recursive: true });
  const stamp = output.generatedAt.replace(/[:.]/g, '-');
  const base = path.join(outputDir, 'legacy-auth-schema-inspection-' + stamp);
  await writeFile(base + '.json', JSON.stringify(output, null, 2), 'utf8');

  const lines = [
    '# Legacy authentication schema inspection',
    '',
    '- Archive: ' + run.sourceServer + '/' + run.sourceDatabase,
    '- Snapshot: ' + run.runKey,
    '- Mode: read-only; column names only',
    '- Candidate tables: ' + inspected.length,
    '',
    '## Candidate tables and columns',
    ...inspected.flatMap(item => [
      '### dbo.' + item.table,
      '- Archived rows: ' + item.archivedRows,
      '- Columns: ' + (item.columns.join(', ') || '(no sample row)'),
      '- Credential-related column names: ' + (item.credentialRelatedColumnNames.join(', ') || 'none identified'),
      '',
    ]),
    '## Veridian authentication',
    '- Stored credential field: User.password',
    '- Verification: bcryptjs.compare',
    '- Hashing: bcryptjs.hash with configured rounds',
    '- Legacy password compatibility: not implemented; source algorithm must be identified first',
    '',
    '## Safety',
    ...output.safety.map(item => '- ' + item),
    '',
  ].join('\\n');
  await writeFile(base + '.md', lines, 'utf8');
  console.log('LEGACY AUTHENTICATION SCHEMA INSPECTION COMPLETE');
  console.log(JSON.stringify(output, null, 2));
  console.log('Markdown report: ' + path.relative(process.cwd(), base + '.md'));
  console.log('JSON report: ' + path.relative(process.cwd(), base + '.json'));
}

main().catch(error => {
  console.error('Legacy authentication schema inspection failed:', error);
  process.exitCode = 1;
}).finally(async () => prisma.$disconnect());
