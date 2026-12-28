import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';
const SOURCE_SCHEMA = 'dbo';
const SOURCE_TABLE = 'service_result_templates';
// Always review one completed archive snapshot; pass --run-key=<key> to inspect another.
const RUN_KEY = process.argv.find(arg => arg.startsWith('--run-key='))?.slice('--run-key='.length)
  ?? 'hospitalbooks-recopy-2026-12-17';
type JsonObject = Record<string, unknown>;

function object(value: Prisma.JsonValue | null | undefined): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
}
function first(payload: JsonObject, keys: string[]): unknown {
  for (const key of keys) {
    const value = payload[key];
    if (value !== null && value !== undefined && String(value).trim() !== '') return value;
  }
  return null;
}
function integer(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}
function normalize(value: unknown): string {
  return String(value ?? '').toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}
function words(value: string): Set<string> {
  const stop = new Set(['and', 'the', 'for', 'of', 'with', 'count', 'level', 'test', 'result', 'absolute']);
  return new Set(value.split(/\s+/).filter(word => word.length > 1 && !stop.has(word)));
}
function similarity(left: string, right: string): number {
  if (!left || !right) return 0;
  if (left === right) return 100;
  const a = words(left), b = words(right);
  if (!a.size || !b.size) return 0;
  let overlap = 0;
  for (const token of a) if (b.has(token)) overlap++;
  return Math.round((overlap / (a.size + b.size - overlap)) * 100);
}
function templateFields(value: Prisma.JsonValue | null): Array<{ label: string; fieldName: string; fieldType: string; unit: string | null; options: string[] }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    const p = object(item as Prisma.JsonValue);
    const label = String(p.label ?? p.description ?? p.fieldName ?? '').trim();
    if (!label) return [];
    return [{
      label,
      fieldName: String(p.fieldName ?? ''),
      fieldType: String(p.fieldType ?? ''),
      unit: p.unit === null || p.unit === undefined ? null : String(p.unit),
      options: Array.isArray(p.options) ? p.options.map(String) : [],
    }];
  });
}

async function main() {
  const [archiveTables, mappings] = await Promise.all([
    prisma.legacyArchiveTable.findMany({
      where: {
        sourceSchema: SOURCE_SCHEMA,
        sourceTable: SOURCE_TABLE,
        run: { is: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, runKey: RUN_KEY, status: 'completed' } },
        status: 'completed',
      },
      select: { id: true, archivedCount: true, expectedCount: true },
    }),
    prisma.legacyServiceMapping.findMany({
      where: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, mappingStatus: 'mapped' },
      select: {
        sourceServiceId: true, sourceCode: true, sourceDescription: true,
        targetServiceCatalogId: true, mappingNotes: true,
      },
      orderBy: { sourceServiceId: 'asc' },
    }),
  ]);

  if (!archiveTables.length) {
    throw new Error('No completed dbo.service_result_templates archive table was found for HospitalBooks. No data was changed.');
  }

  const archiveRows = await prisma.legacyArchiveRow.findMany({
    where: { tableId: { in: archiveTables.map(table => table.id) } },
    select: { sourcePrimaryKey: true, payload: true },
  });
  const templatesByService = new Map<number, Array<{ templateId: string; label: string; unit: string | null; normal: string | null }>>();
  for (const row of archiveRows) {
    const payload = object(row.payload);
    const serviceId = integer(first(payload, ['service_id', 'Service_ID', 'ServiceId']));
    if (serviceId === null) continue;
    const item = {
      templateId: String(first(payload, ['template_id', 'Template_ID', 'TemplateId']) ?? row.sourcePrimaryKey ?? ''),
      label: String(first(payload, ['description', 'Description', 'name', 'Name']) ?? '').trim(),
      unit: first(payload, ['units', 'Units', 'unit', 'Unit']) === null ? null : String(first(payload, ['units', 'Units', 'unit', 'Unit'])),
      normal: first(payload, ['normal', 'Normal', 'normal_range', 'NormalRange']) === null ? null : String(first(payload, ['normal', 'Normal', 'normal_range', 'NormalRange'])),
    };
    if (!item.label) continue;
    const list = templatesByService.get(serviceId) ?? [];
    list.push(item);
    templatesByService.set(serviceId, list);
  }

  const targetIds = [...new Set(mappings.flatMap(mapping => mapping.targetServiceCatalogId ? [mapping.targetServiceCatalogId] : []))];
  const targets = await prisma.serviceCatalog.findMany({
    where: { id: { in: targetIds } },
    select: {
      id: true, code: true, name: true, isActive: true, serviceType: true,
      LabTestTemplate: {
        select: {
          name: true, investigationCode: true, specimenType: true,
          resultTemplate: true, normalRangeTemplate: true, isActive: true,
        },
      },
    },
  });
  const targetById = new Map(targets.map(target => [target.id, target]));

  const services = mappings.map(mapping => {
    const sourceComponents = templatesByService.get(mapping.sourceServiceId) ?? [];
    const target = mapping.targetServiceCatalogId ? targetById.get(mapping.targetServiceCatalogId) : undefined;
    const targetComponents = templateFields(target?.LabTestTemplate?.resultTemplate ?? null);
    const comparisons = sourceComponents.map(source => {
      const ranked = targetComponents.map(candidate => ({
        label: candidate.label,
        fieldName: candidate.fieldName,
        fieldType: candidate.fieldType,
        unit: candidate.unit,
        score: similarity(normalize(source.label), normalize(candidate.label)),
      })).sort((a, b) => b.score - a.score);
      const best = ranked[0] ?? null;
      return {
        legacyTemplateId: source.templateId,
        legacyComponent: source.label,
        legacyUnit: source.unit,
        legacyNormal: source.normal,
        bestTargetComponent: best,
        // Scores are triage hints only. They never constitute automatic clinical approval.
        reviewFlag: !best || best.score < 50 ? 'no_clear_candidate' : best.score < 100 ? 'check_equivalence' : 'name_match_check_units_and_options',
      };
    });
    const isLab = target?.serviceType === 'lab_test';
    return {
      legacyService: {
        id: mapping.sourceServiceId, code: mapping.sourceCode,
        description: mapping.sourceDescription, archivedTemplateComponentCount: sourceComponents.length,
      },
      mapping: { status: 'mapped', targetServiceCatalogId: mapping.targetServiceCatalogId, notes: mapping.mappingNotes },
      target: target ? {
        code: target.code, name: target.name, isActive: target.isActive, serviceType: target.serviceType,
        labTemplate: target.LabTestTemplate ? {
          name: target.LabTestTemplate.name,
          investigationCode: target.LabTestTemplate.investigationCode,
          specimenType: target.LabTestTemplate.specimenType,
          isActive: target.LabTestTemplate.isActive,
          componentCount: targetComponents.length,
          normalRangeTemplate: target.LabTestTemplate.normalRangeTemplate,
        } : null,
      } : null,
      assessment: !target ? 'missing_catalogue_target'
        : !target.isActive ? 'inactive_catalogue_target'
        : !isLab ? 'not_a_lab_test_mapping'
        : !target.LabTestTemplate ? 'lab_target_without_result_template'
        : sourceComponents.length === 0 ? 'no_archived_legacy_components'
        : 'component_review_required',
      componentComparisons: comparisons,
      targetComponents: targetComponents.map(component => ({
        label: component.label, fieldName: component.fieldName, fieldType: component.fieldType,
        unit: component.unit, options: component.options,
      })),
    };
  });

  const report = {
    generatedAt: new Date().toISOString(),
    source: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, sourceSchema: SOURCE_SCHEMA, sourceTable: SOURCE_TABLE, archiveRunKey: RUN_KEY },
    archive: {
      runKey: RUN_KEY,
      tableCount: archiveTables.length,
      archivedRows: archiveRows.length,
      expectedRows: archiveTables.reduce((sum, table) => sum + Number(table.expectedCount ?? 0), 0),
    },
    note: 'READ-ONLY review aid. Component-name similarity is not proof of clinical equivalence. A reviewer must verify specimen, units, result type/options, reference ranges, and historical workflow. This script does not create or change mappings, catalogue records, archived payloads, or operational HMS data.',
    mappedServiceCount: services.length,
    services,
  };
  const outputPath = resolve(process.cwd(), process.argv[2] ?? 'tmp/legacy-result-template-compatibility.json');
  await mkdir(resolve(outputPath, '..'), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + '\n', 'utf8');

  const counts = services.reduce<Record<string, number>>((acc, service) => {
    acc[service.assessment] = (acc[service.assessment] ?? 0) + 1;
    return acc;
  }, {});
  console.log('LEGACY RESULT TEMPLATE COMPATIBILITY REPORT COMPLETE (READ ONLY)');
  console.log(JSON.stringify({
    outputPath, archivedTemplateRows: archiveRows.length, mappedServices: services.length,
    assessmentCounts: counts,
    servicesRequiringComponentReview: services.filter(service => service.assessment === 'component_review_required').length,
    noLegacyTemplateComponents: services.filter(service => service.assessment === 'no_archived_legacy_components').length,
  }, null, 2));
  console.log('No database records were changed.');
}

main().catch(error => {
  console.error('Legacy result-template compatibility audit failed:', error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
