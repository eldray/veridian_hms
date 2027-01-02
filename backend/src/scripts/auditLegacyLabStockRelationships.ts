import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const BATCH = 500;
const runKey = process.argv.find(value => value.startsWith('--run-key='))?.slice('--run-key='.length) ?? null;
const database = process.env.LEGACY_SQLSERVER_DATABASE;

async function findRowsByIds<T>(delegate: any, ids: string[], select: Record<string, boolean>): Promise<T[]> {
  const unique = [...new Set(ids)];
  const rows: T[] = [];
  for (let i = 0; i < unique.length; i += BATCH) {
    rows.push(...await delegate.findMany({ where: { id: { in: unique.slice(i, i + BATCH) } }, select }));
  }
  return rows;
}

async function findByIds(delegate: any, ids: string[]): Promise<Array<{ id: string }>> {
  return findRowsByIds(delegate, ids, { id: true });
}

async function main() {
  if (!runKey || !database) throw new Error('Use --run-key=<completed archive run> and set LEGACY_SQLSERVER_DATABASE.');
  const archive = await prisma.legacyArchiveRun.findUnique({
    where: { sourceSystem_sourceDatabase_runKey: { sourceSystem: 'sqlserver', sourceDatabase: database, runKey } },
    select: { status: true },
  });
  if (!archive || archive.status !== 'completed') throw new Error(`Completed archive not found: ${database} / ${runKey}`);

  const [maps, serviceMappings] = await Promise.all([
    prisma.legacyEntityMap.findMany({
      where: { sourceSystem: 'hospitalbooks', runKey },
      select: { targetModel: true, targetId: true },
    }),
    prisma.legacyServiceMapping.findMany({
      where: { sourceSystem: 'sqlserver', sourceDatabase: database, mappingStatus: 'mapped', targetServiceCatalogId: { not: null } },
      select: { targetServiceCatalogId: true },
    }),
  ]);
  const idsFor = (model: string) => [...new Set(maps.filter(row => row.targetModel === model).map(row => row.targetId))];
  const labIds = idsFor('LabTest');
  const medicationIds = idsFor('Medication');
  const catalogIds = [...new Set(serviceMappings.flatMap(row => row.targetServiceCatalogId ? [row.targetServiceCatalogId] : []))];

  const [labs, medications, services] = await Promise.all([
    findRowsByIds<{ id: string; templateId: string; serviceCatalogId: string | null }>(prisma.labTest, labIds, { id: true, templateId: true, serviceCatalogId: true }),
    findRowsByIds<{ id: string; stockItemId: string | null; serviceCatalogId: string | null }>(prisma.medication, medicationIds, { id: true, stockItemId: true, serviceCatalogId: true }),
    findRowsByIds<{ id: string; code: string; serviceType: string; diagnosisId: string | null; labTestTemplateId: string | null; procedureTemplateId: string | null; stockItemId: string | null; wardId: string | null; scanTemplateId: string | null; consultationTypeId: string | null; gdrgTariffId: string | null }>(prisma.serviceCatalog, catalogIds, { id: true, code: true, serviceType: true, diagnosisId: true,
      labTestTemplateId: true, procedureTemplateId: true, stockItemId: true, wardId: true, scanTemplateId: true,
      consultationTypeId: true, gdrgTariffId: true }),
  ]);

  const referenced = {
    labTemplates: [...new Set(labs.map(row => row.templateId))],
    serviceCatalogs: [...new Set([...labs, ...medications].flatMap(row => row.serviceCatalogId ? [row.serviceCatalogId] : []))],
    stockItems: [...new Set([...medications.flatMap(row => row.stockItemId ? [row.stockItemId] : []),
      ...services.flatMap(row => row.stockItemId ? [row.stockItemId] : [])])],
    diagnoses: [...new Set(services.flatMap(row => row.diagnosisId ? [row.diagnosisId] : []))],
    procedureTemplates: [...new Set(services.flatMap(row => row.procedureTemplateId ? [row.procedureTemplateId] : []))],
    wards: [...new Set(services.flatMap(row => row.wardId ? [row.wardId] : []))],
    scanTemplates: [...new Set(services.flatMap(row => row.scanTemplateId ? [row.scanTemplateId] : []))],
    consultationTypes: [...new Set(services.flatMap(row => row.consultationTypeId ? [row.consultationTypeId] : []))],
    gdrgTariffs: [...new Set(services.flatMap(row => row.gdrgTariffId ? [row.gdrgTariffId] : []))],
  };
  const [labTemplates, serviceCatalogs, stockItems, diagnoses, procedureTemplates, wards, scanTemplates, consultationTypes, gdrgTariffs] = await Promise.all([
    findByIds(prisma.labTestTemplate, referenced.labTemplates),
    findByIds(prisma.serviceCatalog, referenced.serviceCatalogs),
    findByIds(prisma.stockItem, referenced.stockItems),
    findByIds(prisma.diagnosis, referenced.diagnoses),
    findByIds(prisma.procedureTemplate, referenced.procedureTemplates),
    findByIds(prisma.ward, referenced.wards),
    findByIds(prisma.scanTemplate, referenced.scanTemplates),
    findByIds(prisma.consultationType, referenced.consultationTypes),
    findByIds(prisma.gDRGTariff, referenced.gdrgTariffs),
  ]);
  const found = {
    labTemplates: new Set(labTemplates.map(row => row.id)), serviceCatalogs: new Set(serviceCatalogs.map(row => row.id)),
    stockItems: new Set(stockItems.map(row => row.id)), diagnoses: new Set(diagnoses.map(row => row.id)),
    procedureTemplates: new Set(procedureTemplates.map(row => row.id)), wards: new Set(wards.map(row => row.id)),
    scanTemplates: new Set(scanTemplates.map(row => row.id)), consultationTypes: new Set(consultationTypes.map(row => row.id)),
    gdrgTariffs: new Set(gdrgTariffs.map(row => row.id)),
  };
  const issues: Array<Record<string, string>> = [];
  const check = (kind: string, id: string, field: string, value: string | null, set: Set<string>, required = false) => {
    if (value && !set.has(value)) issues.push({ kind, targetId: id, field, referencedId: value });
    if (required && !value) issues.push({ kind, targetId: id, field, referencedId: '(null)' });
  };
  for (const row of labs) {
    check('LabTest', row.id, 'templateId', row.templateId, found.labTemplates, true);
    check('LabTest', row.id, 'serviceCatalogId', row.serviceCatalogId, found.serviceCatalogs);
  }
  for (const row of medications) {
    check('Medication', row.id, 'stockItemId', row.stockItemId, found.stockItems);
    check('Medication', row.id, 'serviceCatalogId', row.serviceCatalogId, found.serviceCatalogs);
  }
  for (const row of services) {
    check('ServiceCatalog', row.id, 'diagnosisId', row.diagnosisId, found.diagnoses);
    check('ServiceCatalog', row.id, 'labTestTemplateId', row.labTestTemplateId, found.labTemplates);
    check('ServiceCatalog', row.id, 'procedureTemplateId', row.procedureTemplateId, found.procedureTemplates);
    check('ServiceCatalog', row.id, 'stockItemId', row.stockItemId, found.stockItems);
    check('ServiceCatalog', row.id, 'wardId', row.wardId, found.wards);
    check('ServiceCatalog', row.id, 'scanTemplateId', row.scanTemplateId, found.scanTemplates);
    check('ServiceCatalog', row.id, 'consultationTypeId', row.consultationTypeId, found.consultationTypes);
    check('ServiceCatalog', row.id, 'gdrgTariffId', row.gdrgTariffId, found.gdrgTariffs);
  }

  const report = {
    runKey, sourceDatabase: database, generatedAt: new Date().toISOString(), readOnly: true,
    scope: 'Checks mapped lab tests, medications and mapped service-catalogue entries against their required/optional catalogue references. Does not audit billing, claims or stock ledger transactions.',
    mappingCounts: { LabTest: labIds.length, Medication: medicationIds.length, ServiceCatalog: catalogIds.length },
    checked: { labTests: labs.length, medications: medications.length, serviceCatalogEntries: services.length },
    referenceCounts: Object.fromEntries(Object.entries(referenced).map(([key, values]) => [key, values.length])),
    issueCount: issues.length, issues,
    notes: [
      'Nullable medication stock-item and service-catalogue references are allowed and are not flagged when null.',
      'A mapped service catalogue entry may legitimately have only the relation appropriate to its service type; null optional relations are not errors.',
      'No operational rows, archive rows, or crosswalks are created, updated, deleted or remapped.',
    ],
  };
  const outDir = path.resolve(process.cwd(), 'reports', 'legacy-cutover');
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, `lab-stock-relationships-${runKey}.json`);
  await writeFile(outFile, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ report: outFile, ...report }, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
