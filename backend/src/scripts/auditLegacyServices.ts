import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PrismaClient, Prisma } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';

type Payload = Record<string, unknown>;

function asObject(value: Prisma.JsonValue): Payload {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Payload
    : {};
}

function firstValue(payload: Payload, keys: string[]): unknown {
  for (const key of keys) {
    const value = payload[key];
    if (value !== null && value !== undefined && String(value).trim() !== '') return value;
  }
  return null;
}

function asText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value).trim() || null;
}

function asInteger(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function truthyFlag(value: unknown): boolean {
  return ['1', 'true', 'yes', 'y'].includes(String(value ?? '').trim().toLowerCase());
}

async function main() {
  const [serviceRows, attendanceRows, mappings] = await Promise.all([
    prisma.legacyImportRecord.findMany({
      where: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, sourceTable: 'Service_List' },
      select: { sourcePrimaryKey: true, payload: true },
    }),
    prisma.legacyImportRecord.findMany({
      where: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, sourceTable: 'Attendance_Service' },
      select: { payload: true },
    }),
    prisma.legacyServiceMapping.findMany({
      where: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE },
      select: {
        sourceServiceId: true, sourceCode: true, sourceDescription: true,
        targetServiceCatalogId: true, mappingStatus: true, mappingNotes: true,
      },
    }),
  ]);

  if (!serviceRows.length || !attendanceRows.length) {
    throw new Error('Staged Service_List or Attendance_Service records are missing. Run the staging importer first.');
  }

  const usage = new Map<number, number>();
  for (const row of attendanceRows) {
    const payload = asObject(row.payload);
    const serviceId = asInteger(firstValue(payload, ['Service_ID', 'ServiceId', 'service_id']));
    if (serviceId !== null) usage.set(serviceId, (usage.get(serviceId) ?? 0) + 1);
  }

  const mappingById = new Map(mappings.map(mapping => [mapping.sourceServiceId, mapping]));
  const targetIds = [...new Set(mappings.map(mapping => mapping.targetServiceCatalogId).filter((id): id is string => Boolean(id)))];
  const targets = targetIds.length
    ? await prisma.serviceCatalog.findMany({
        where: { id: { in: targetIds } },
        select: { id: true, code: true, name: true, isActive: true },
      })
    : [];
  const targetById = new Map(targets.map(target => [target.id, target]));

  const usedServices = serviceRows.map(row => {
    const payload = asObject(row.payload);
    const id = asInteger(firstValue(payload, ['Service_ID', 'ServiceId', 'service_id'])) ?? asInteger(row.sourcePrimaryKey);
    if (id === null) return null;
    const mapping = mappingById.get(id);
    const target = mapping?.targetServiceCatalogId ? targetById.get(mapping.targetServiceCatalogId) : null;
    return {
      legacyServiceId: id,
      legacyCode: asText(firstValue(payload, ['Service_Code', 'ServiceCode', 'Code', 'service_code'])),
      description: asText(firstValue(payload, ['Service_Description', 'Service_Name', 'Description', 'Name', 'service_description'])),
      categoryId: asText(firstValue(payload, ['Category_ID', 'CategoryId'])),
      financialCategoryId: asText(firstValue(payload, ['FinancialCategoryID', 'Financial_Category_ID', 'FinancialCategoryId'])),
      isTopUp: truthyFlag(firstValue(payload, ['IsTopUp', 'is_top_up', 'Is_Top_Up'])),
      transactionCount: usage.get(id) ?? 0,
      mappingStatus: mapping?.mappingStatus ?? 'unmapped',
      targetServiceCatalogId: mapping?.targetServiceCatalogId ?? null,
      targetCode: target?.code ?? null,
      targetName: target?.name ?? null,
      targetIsActive: target?.isActive ?? null,
      mappingNotes: mapping?.mappingNotes ?? null,
    };
  }).filter((item): item is NonNullable<typeof item> => item !== null)
    .filter(item => item.transactionCount > 0)
    .sort((a, b) => b.transactionCount - a.transactionCount || a.legacyServiceId - b.legacyServiceId);

  const byCode = new Map<string, typeof usedServices>();
  for (const item of usedServices) {
    if (!item.legacyCode) continue;
    const key = item.legacyCode.toUpperCase();
    byCode.set(key, [...(byCode.get(key) ?? []), item]);
  }
  const duplicateCodes = [...byCode.entries()]
    .filter(([, items]) => items.length > 1)
    .map(([code, items]) => ({ code, legacyServiceIds: items.map(item => item.legacyServiceId), descriptions: items.map(item => item.description) }));

  const statusCounts = usedServices.reduce<Record<string, number>>((counts, item) => {
    counts[item.mappingStatus] = (counts[item.mappingStatus] ?? 0) + 1;
    return counts;
  }, {});
  const report = {
    generatedAt: new Date().toISOString(),
    source: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE },
    stagingCounts: { serviceDefinitions: serviceRows.length, attendanceServiceTransactions: attendanceRows.length },
    usedServiceCount: usedServices.length,
    statusCounts,
    duplicateCodes,
    services: usedServices,
  };

  const outputPath = resolve(process.cwd(), process.argv[2] ?? 'tmp/legacy-service-audit.json');
  await mkdir(resolve(outputPath, '..'), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + '\n', 'utf8');

  console.log('LEGACY SERVICE AUDIT COMPLETE (READ ONLY)');
  console.log(JSON.stringify({
    outputPath,
    stagingCounts: report.stagingCounts,
    usedServiceCount: report.usedServiceCount,
    statusCounts,
    duplicateCodeGroups: duplicateCodes.length,
    unmappedOrReview: usedServices.filter(item => !['mapped', 'retired'].includes(item.mappingStatus)).length,
    inactiveOrMissingTargets: usedServices.filter(item => item.mappingStatus === 'mapped' && item.targetIsActive !== true).length,
  }, null, 2));
  console.log('No operational HMS records or catalogue entries were changed.');
}

main().catch(error => {
  console.error('Legacy service audit failed:', error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
