import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';
const SOURCE_SCHEMA = 'dbo';
type Payload = Record<string, unknown>;

function arg(name: string): string | null {
  const value = process.argv.find(item => item.startsWith(`--${name}=`));
  return value ? value.slice(name.length + 3).trim() || null : null;
}
function object(value: Prisma.JsonValue): Payload {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Payload : {};
}
function first(payload: Payload, keys: string[]): unknown {
  for (const key of keys) {
    const value = payload[key];
    if (value !== null && value !== undefined && String(value).trim() !== '') return value;
  }
  return null;
}
function textValue(value: unknown): string | null {
  return value === null || value === undefined || String(value).trim() === '' ? null : String(value).trim();
}
function intValue(value: unknown): number | null {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}
function normalizeCode(value: unknown): string {
  return String(value ?? '').trim().toUpperCase().replace(/^(PROC|SCAN)-/, '');
}
function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value as object).sort().map(key => `${JSON.stringify(key)}:${stable((value as Payload)[key])}`).join(',')}}`;
}

async function loadSnapshot(runKey: string) {
  const run = await prisma.legacyArchiveRun.findUnique({
    where: { sourceSystem_sourceDatabase_runKey: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, runKey } },
    include: { tables: { where: { sourceSchema: SOURCE_SCHEMA, sourceTable: { in: ['Service_List', 'service_result_templates'] } } } },
  });
  if (!run || run.status !== 'completed') throw new Error(`Archive run "${runKey}" is missing or not completed.`);
  const serviceTable = run.tables.find(table => table.sourceTable.toLowerCase() === 'service_list');
  const templateTable = run.tables.find(table => table.sourceTable.toLowerCase() === 'service_result_templates');
  if (!serviceTable || serviceTable.status !== 'completed' || !templateTable || templateTable.status !== 'completed') {
    throw new Error(`Archive run "${runKey}" does not contain completed Service_List and service_result_templates tables.`);
  }
  const [serviceRows, templateRows] = await Promise.all([
    prisma.legacyArchiveRow.findMany({ where: { tableId: serviceTable.id }, select: { sourcePrimaryKey: true, payload: true } }),
    prisma.legacyArchiveRow.findMany({ where: { tableId: templateTable.id }, select: { sourcePrimaryKey: true, payload: true } }),
  ]);
  const services = new Map<number, { code: string | null; description: string | null }>();
  for (const row of serviceRows) {
    const payload = object(row.payload);
    const id = intValue(first(payload, ['Service_ID', 'ServiceId', 'service_id'])) ?? intValue(row.sourcePrimaryKey);
    if (id === null) continue;
    services.set(id, {
      code: textValue(first(payload, ['Service_Code', 'ServiceCode', 'Code', 'code', 'service_code'])),
      description: textValue(first(payload, ['Service_Description', 'Service_Name', 'Description', 'Name', 'service_description'])),
    });
  }
  const templates = new Map<number, Array<{ id: string; label: string | null; fingerprint: string }>>();
  for (const row of templateRows) {
    const payload = object(row.payload);
    const serviceId = intValue(first(payload, ['service_id', 'Service_ID', 'ServiceId']));
    if (serviceId === null) continue;
    const id = textValue(first(payload, ['template_id', 'Template_ID', 'TemplateId', 'result_template_id', 'ResultTemplateId'])) ?? row.sourcePrimaryKey ?? 'NO_SOURCE_KEY';
    const label = textValue(first(payload, ['description', 'Description', 'name', 'Name', 'result_name', 'ResultName']));
    const item = { id, label, fingerprint: stable(payload) };
    templates.set(serviceId, [...(templates.get(serviceId) ?? []), item]);
  }
  return { runKey, services, templates, serviceRowCount: serviceRows.length, templateRowCount: templateRows.length };
}

async function main() {
  const runKey = arg('run-key');
  if (!runKey) throw new Error('Supply --run-key=<completed-archive-run-key>.');
  const compareRunKey = arg('compare-run-key');
  const [snapshot, comparison, mappings] = await Promise.all([
    loadSnapshot(runKey),
    compareRunKey ? loadSnapshot(compareRunKey) : Promise.resolve(null),
    prisma.legacyServiceMapping.findMany({
      where: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE },
      select: { sourceServiceId: true, sourceCode: true, sourceDescription: true, targetServiceCatalogId: true, mappingStatus: true },
      orderBy: { sourceServiceId: 'asc' },
    }),
  ]);
  const targetIds = [...new Set(mappings.map(item => item.targetServiceCatalogId).filter((id): id is string => Boolean(id)))];
  const targets = targetIds.length ? await prisma.serviceCatalog.findMany({
    where: { id: { in: targetIds } }, select: { id: true, code: true, name: true, isActive: true },
  }) : [];
  const targetById = new Map(targets.map(target => [target.id, target]));
  const issues: Array<Record<string, unknown>> = [];
  const mappingRows = mappings.map(mapping => {
    const source = snapshot.services.get(mapping.sourceServiceId);
    const target = mapping.targetServiceCatalogId ? targetById.get(mapping.targetServiceCatalogId) : null;
    const sourceCodeChanged = Boolean(source && mapping.sourceCode && normalizeCode(source.code) !== normalizeCode(mapping.sourceCode));
    const missingSource = !source;
    const mapped = mapping.mappingStatus === 'mapped';
    const invalidTarget = mapped && (!target || !target.isActive);
    const templateItems = snapshot.templates.get(mapping.sourceServiceId) ?? [];
    let templateChange: string | null = null;
    if (comparison) {
      const before = (comparison.templates.get(mapping.sourceServiceId) ?? []).map(item => item.fingerprint).sort();
      const after = templateItems.map(item => item.fingerprint).sort();
      if (stable(before) !== stable(after)) templateChange = 'template_rows_changed';
    }
    if (missingSource) issues.push({ serviceId: mapping.sourceServiceId, issue: 'mapping_source_service_missing_from_snapshot' });
    if (sourceCodeChanged) issues.push({ serviceId: mapping.sourceServiceId, issue: 'source_code_changed', savedCode: mapping.sourceCode, snapshotCode: source?.code });
    if (invalidTarget) issues.push({ serviceId: mapping.sourceServiceId, issue: 'mapped_target_missing_or_inactive', targetId: mapping.targetServiceCatalogId });
    if (templateChange) issues.push({ serviceId: mapping.sourceServiceId, issue: templateChange });
    return {
      sourceServiceId: mapping.sourceServiceId,
      savedSourceCode: mapping.sourceCode,
      snapshotSourceCode: source?.code ?? null,
      snapshotDescription: source?.description ?? null,
      mappingStatus: mapping.mappingStatus,
      targetCode: target?.code ?? null,
      targetName: target?.name ?? null,
      targetActive: target?.isActive ?? null,
      archivedTemplateCount: templateItems.length,
      archivedTemplateIds: templateItems.map(item => item.id),
      templateChange,
      status: missingSource || sourceCodeChanged || invalidTarget ? 'needs_review' : 'valid',
    };
  });
  const mappedCount = mappingRows.filter(row => row.mappingStatus === 'mapped').length;
  const reviewMappings = mappingRows.filter(row => row.mappingStatus === 'review');
  const registeredServiceIds = new Set(mappings.map(mapping => mapping.sourceServiceId));
  const sourceServicesWithoutMapping = [...snapshot.services.entries()]
    .filter(([serviceId]) => !registeredServiceIds.has(serviceId))
    .sort(([a], [b]) => a - b)
    .map(([sourceServiceId, service]) => {
      const templateItems = snapshot.templates.get(sourceServiceId) ?? [];
      return {
        sourceServiceId,
        sourceCode: service.code,
        sourceDescription: service.description,
        archivedTemplateCount: templateItems.length,
        archivedTemplateIds: templateItems.map(item => item.id),
        status: 'no_saved_mapping_record',
      };
    });
  const report = {
    generatedAt: new Date().toISOString(),
    source: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, sourceSchema: SOURCE_SCHEMA },
    archive: { runKey, serviceDefinitionRows: snapshot.serviceRowCount, resultTemplateRows: snapshot.templateRowCount },
    comparison: comparison ? { runKey: comparison.runKey } : null,
    summary: {
      savedMappingCount: mappings.length,
      mappedCount,
      reviewMappings: reviewMappings.length,
      mappingsNeedingReview: reviewMappings.length,
      validRegistryRows: mappingRows.filter(row => row.status === 'valid').length,
      technicalValidationIssues: issues.length,
      issues: issues.length,
      sourceServicesWithoutMappingRecord: sourceServicesWithoutMapping.length,
      templateChanges: mappingRows.filter(row => row.templateChange).length,
    },
    issues,
    mappings: mappingRows,
    sourceServicesWithoutMapping,
    safety: 'Read-only validation. Does not alter archive rows, mapping decisions, catalogue entries, historical results or operational HMS records.',
  };
  const outputPath = resolve(process.cwd(), arg('output') ?? `tmp/legacy-mapping-validation-${runKey}.json`);
  await mkdir(resolve(outputPath, '..'), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log('LEGACY MAPPING REGISTRY VALIDATION (READ ONLY)');
  console.log(JSON.stringify({ outputPath, ...report.summary, archiveRunKey: runKey, comparedWith: compareRunKey ?? null }, null, 2));
  if (issues.length) {
    console.error('Mapping validation found issues. Review the report before using this snapshot for historical service/result conversion.');
    process.exitCode = 2;
  } else {
    console.log(`All ${mappings.length} saved mapping records pass technical validation; ${reviewMappings.length} remain marked for review; ${sourceServicesWithoutMapping.length} source services have no saved mapping record.`);
  }
}

main().catch(error => {
  console.error('Legacy mapping validation failed:', error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
