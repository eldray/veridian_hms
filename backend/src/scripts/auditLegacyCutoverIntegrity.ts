import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const BATCH = 500;
const arg = (name: string) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;

// Only these known Prisma model names are checked for target-row existence.
// Unknown targetModel values are reported, never guessed or queried dynamically.
const DELEGATES: Record<string, string> = {
  User: 'user', Patient: 'patient', Attendance: 'attendance', Admission: 'admission',
  Ward: 'ward', Bed: 'bed', Diagnosis: 'diagnosis', Vitals: 'vitals',
  LabTest: 'labTest', NursingNote: 'nursingNote', Medication: 'medication',
  AttendanceDiagnosis: 'attendanceDiagnosis',
  // These importer labels are aliases to existing target records, not separate Prisma models.
  AttendanceNotes: 'attendance', DiagnosisExisting: 'diagnosis', WardExisting: 'ward',
};

async function main() {
  const runKey = arg('run-key');
  const database = process.env.LEGACY_SQLSERVER_DATABASE;
  if (!runKey || !database) throw new Error('Use --run-key=<completed archive run> and set LEGACY_SQLSERVER_DATABASE.');
  const archiveRun = await prisma.legacyArchiveRun.findUnique({
    where: { sourceSystem_sourceDatabase_runKey: { sourceSystem: 'sqlserver', sourceDatabase: database, runKey } },
    select: { id: true, status: true },
  });
  if (!archiveRun || archiveRun.status !== 'completed') throw new Error(`Completed archive not found: ${database} / ${runKey}`);

  const [archiveTables, mappings] = await Promise.all([
    prisma.legacyArchiveTable.findMany({
      where: { runId: archiveRun.id, sourceSchema: 'dbo' },
      select: { sourceTable: true, status: true, archivedCount: true },
      orderBy: { sourceTable: 'asc' },
    }),
    prisma.legacyEntityMap.findMany({
      where: { sourceSystem: 'hospitalbooks', runKey },
      select: { sourceTable: true, sourceKey: true, targetModel: true, targetId: true },
      orderBy: [{ sourceTable: 'asc' }, { sourceKey: 'asc' }],
    }),
  ]);

  const archivedByTable = new Map(archiveTables.map(t => [t.sourceTable, t]));
  // Append in-place. Repeated array spreads here become quadratic for the
  // large HospitalBooks crosswalk and can make the audit appear frozen.
  const mappingByTable = new Map<string, typeof mappings>();
  const mappingByModel = new Map<string, typeof mappings>();
  for (let index = 0; index < mappings.length; index++) {
    const row = mappings[index];
    const tableRows = mappingByTable.get(row.sourceTable);
    if (tableRows) tableRows.push(row);
    else mappingByTable.set(row.sourceTable, [row]);

    const modelRows = mappingByModel.get(row.targetModel);
    if (modelRows) modelRows.push(row);
    else mappingByModel.set(row.targetModel, [row]);

    if ((index + 1) % 50000 === 0) {
      console.log(`Indexed ${index + 1}/${mappings.length} legacy mappings...`);
    }
  }
  console.log(`Indexed all ${mappings.length} legacy mappings across ${mappingByTable.size} source tables and ${mappingByModel.size} target models.`);

  const targetChecks: Array<Record<string, unknown>> = [];
  const unsupportedModels: string[] = [];
  let missingTargetRows = 0;
  for (const [model, rows] of mappingByModel) {
    console.log(`Checking target model ${model} (${rows.length} mappings)...`);
    const delegateName = DELEGATES[model];
    if (!delegateName) { unsupportedModels.push(model); continue; }
    const delegate = (prisma as any)[delegateName];
    if (!delegate?.findMany) { unsupportedModels.push(model); continue; }
    const ids = [...new Set(rows.map(row => row.targetId))];
    const found = new Set<string>();
    for (let i = 0; i < ids.length; i += BATCH) {
      const batch = ids.slice(i, i + BATCH);
      const existing = await delegate.findMany({ where: { id: { in: batch } }, select: { id: true } });
      for (const item of existing) found.add(item.id);
      if (i === 0 || i + BATCH >= ids.length || (i / BATCH) % 20 === 0) {
        console.log(`  ${model}: checked ${Math.min(i + BATCH, ids.length)}/${ids.length} target IDs...`);
      }
    }
    const missing = ids.filter(id => !found.has(id));
    missingTargetRows += missing.length;
    targetChecks.push({ targetModel: model, mappedRows: rows.length, distinctTargetIds: ids.length, targetRowsFound: found.size, missingTargetCount: missing.length, missingTargetIds: missing.slice(0, 100) });
    console.log(`Finished ${model}: ${found.size} found, ${missing.length} missing.`);
  }

  const sourceCoverage = archiveTables.map(table => {
    const rows = mappingByTable.get(table.sourceTable) ?? [];
    const count = Number(table.archivedCount);
    return {
      sourceTable: table.sourceTable, archiveStatus: table.status, archivedRows: count,
      mappedRows: rows.length, unmappedRows: Math.max(0, count - rows.length),
      mappingExceedsArchiveRows: rows.length > count,
    };
  });
  const mappedTablesMissingFromArchive = [...mappingByTable.keys()].filter(name => !archivedByTable.has(name));
  const totals = {
    archiveTables: archiveTables.length,
    completedArchiveTables: archiveTables.filter(t => t.status === 'completed').length,
    incompleteArchiveTables: archiveTables.filter(t => t.status !== 'completed').map(t => t.sourceTable),
    archivedRows: archiveTables.reduce((sum, t) => sum + Number(t.archivedCount), 0),
    legacyEntityMappings: mappings.length,
    mappedSourceTables: mappingByTable.size,
    targetModels: mappingByModel.size,
    missingTargetRows,
    unsupportedTargetModels: unsupportedModels.length,
    mappedTablesMissingFromArchive: mappedTablesMissingFromArchive.length,
  };
  const report = {
    runKey, sourceDatabase: database, generatedAt: new Date().toISOString(), readOnly: true,
    scope: 'Archive table coverage and legacy_entity_map target existence. This is a crosswalk integrity audit; use the separate clinical relationship diagnostic for parent/child integrity.',
    totals, sourceCoverage, targetChecks, unsupportedTargetModels: unsupportedModels,
    mappedTablesMissingFromArchive,
  };
  const outDir = path.resolve(process.cwd(), 'reports', 'legacy-cutover');
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, `cutover-integrity-${runKey}.json`);
  await writeFile(outFile, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ report: outFile, ...report }, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
