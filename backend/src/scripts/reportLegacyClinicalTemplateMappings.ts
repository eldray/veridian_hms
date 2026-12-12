import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';
const SOURCE_SCHEMA = 'dbo';
type Payload = Record<string, unknown>;

function object(value: Prisma.JsonValue | null | undefined): Payload {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Payload : {};
}
function first(payload: Payload, keys: string[]): unknown {
  for (const key of keys) {
    const found = payload[key];
    if (found !== null && found !== undefined && String(found).trim() !== '') return found;
  }
  return null;
}
function asText(value: unknown): string | null {
  return value === null || value === undefined || String(value).trim() === '' ? null : String(value).trim();
}
function asInt(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}
function normalize(value: unknown): string {
  return String(value ?? '').toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}
function tokens(value: unknown): Set<string> {
  const stop = new Set(['and', 'the', 'for', 'of', 'with', 'test', 'result', 'level', 'count', 'routine', 'examination']);
  return new Set(normalize(value).split(/\s+/).filter(token => token.length > 1 && !stop.has(token)));
}
function similarity(a: unknown, b: unknown): number {
  const left = tokens(a), right = tokens(b);
  if (!left.size || !right.size) return 0;
  let overlap = 0;
  for (const token of left) if (right.has(token)) overlap++;
  return overlap / (left.size + right.size - overlap);
}
function unitCompatible(a: unknown, b: unknown): boolean | null {
  const left = normalize(a), right = normalize(b);
  if (!left || !right) return null;
  return left === right;
}
function jsonArray(value: Prisma.JsonValue | null | undefined): Payload[] {
  if (!Array.isArray(value)) return [];
  return value.map(item => object(item as Prisma.JsonValue));
}
function fields(value: Prisma.JsonValue | null | undefined) {
  return jsonArray(value).flatMap(item => {
    const label = asText(first(item, ['label', 'description', 'fieldName', 'name']));
    if (!label) return [];
    return [{
      label,
      fieldName: asText(item.fieldName),
      fieldType: asText(first(item, ['fieldType', 'dataType', 'type'])),
      unit: asText(first(item, ['unit', 'units'])),
      options: Array.isArray(item.options) ? item.options.map(String) : [],
    }];
  });
}
function optionLink(payload: Payload, templateIds: Set<string>, serviceId: number): string | null {
  for (const [key, raw] of Object.entries(payload)) {
    if (raw === null || raw === undefined) continue;
    const keyNorm = key.toLowerCase();
    if (/template.*id|result.*id|component.*id/.test(keyNorm) && templateIds.has(String(raw))) return key;
    if (/service.*id/.test(keyNorm) && String(raw) === String(serviceId)) return key;
  }
  return null;
}
function optionValues(payload: Payload): string[] {
  const result: string[] = [];
  for (const [key, raw] of Object.entries(payload)) {
    if (raw === null || raw === undefined || /id$/i.test(key)) continue;
    if (/option|value|description|name|result|text/i.test(key)) {
      const value = String(raw).trim();
      if (value && value.length < 250) result.push(value);
    }
  }
  return [...new Set(result)];
}

async function main() {
  const archiveTables = await prisma.legacyArchiveTable.findMany({
    where: {
      sourceSchema: SOURCE_SCHEMA,
      sourceTable: { in: ['Service_List', 'Attendance_Service', 'service_result_templates', 'service_result_options'] },
      run: { is: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, status: 'completed' } },
      status: 'completed',
    },
    select: { id: true, sourceTable: true, expectedCount: true, archivedCount: true },
  });
  const tableIds = (name: string) => archiveTables.filter(t => t.sourceTable.toLowerCase() === name.toLowerCase()).map(t => t.id);
  const serviceTableIds = tableIds('Service_List');
  const attendanceTableIds = tableIds('Attendance_Service');
  const templateTableIds = tableIds('service_result_templates');
  const optionTableIds = tableIds('service_result_options');
  if (!serviceTableIds.length || !templateTableIds.length) {
    throw new Error('Completed Service_List and service_result_templates archive tables are required. No data was changed.');
  }

  const [serviceRows, attendanceRows, templateRows, optionRows, mappings, catalogue] = await Promise.all([
    prisma.legacyArchiveRow.findMany({ where: { tableId: { in: serviceTableIds } }, select: { sourcePrimaryKey: true, payload: true } }),
    attendanceTableIds.length
      ? prisma.legacyArchiveRow.findMany({ where: { tableId: { in: attendanceTableIds } }, select: { payload: true } })
      : Promise.resolve([]),
    prisma.legacyArchiveRow.findMany({ where: { tableId: { in: templateTableIds } }, select: { sourcePrimaryKey: true, payload: true } }),
    optionTableIds.length
      ? prisma.legacyArchiveRow.findMany({ where: { tableId: { in: optionTableIds } }, select: { sourcePrimaryKey: true, payload: true } })
      : Promise.resolve([]),
    prisma.legacyServiceMapping.findMany({
      where: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE },
      select: { sourceServiceId: true, sourceCode: true, sourceDescription: true, mappingStatus: true, targetServiceCatalogId: true, mappingNotes: true },
    }),
    prisma.serviceCatalog.findMany({
      where: { isActive: true },
      select: {
        id: true, code: true, name: true, isActive: true, serviceType: true, serviceCategory: true,
        LabTestTemplate: { select: { name: true, investigationCode: true, specimenType: true, resultTemplate: true, normalRangeTemplate: true, isActive: true } },
      },
    }),
  ]);

  const usage = new Map<number, number>();
  for (const row of attendanceRows) {
    const p = object(row.payload);
    const id = asInt(first(p, ['Service_ID', 'ServiceId', 'service_id']));
    if (id !== null) usage.set(id, (usage.get(id) ?? 0) + 1);
  }
  const mappingById = new Map(mappings.map(m => [m.sourceServiceId, m]));
  const componentsByService = new Map<number, Array<{
    templateId: string; label: string; unit: string | null; normal: string | null;
    fieldType: string | null; raw: Payload;
  }>>();
  const templateIdsByService = new Map<number, Set<string>>();
  for (const row of templateRows) {
    const p = object(row.payload);
    const serviceId = asInt(first(p, ['service_id', 'Service_ID', 'ServiceId']));
    if (serviceId === null) continue;
    const templateId = String(first(p, ['template_id', 'Template_ID', 'TemplateId', 'result_template_id', 'ResultTemplateId']) ?? row.sourcePrimaryKey ?? '');
    const label = asText(first(p, ['description', 'Description', 'name', 'Name', 'result_name', 'ResultName']));
    if (!label) continue;
    const component = {
      templateId, label,
      unit: asText(first(p, ['units', 'Units', 'unit', 'Unit'])),
      normal: asText(first(p, ['normal', 'Normal', 'normal_range', 'NormalRange'])),
      fieldType: asText(first(p, ['field_type', 'FieldType', 'data_type', 'DataType', 'result_type', 'ResultType'])),
      raw: p,
    };
    const list = componentsByService.get(serviceId) ?? [];
    list.push(component);
    componentsByService.set(serviceId, list);
    const ids = templateIdsByService.get(serviceId) ?? new Set<string>();
    ids.add(templateId);
    templateIdsByService.set(serviceId, ids);
  }

  const optionsByService = new Map<number, Array<{ sourcePrimaryKey: string | null; linkedBy: string | null; values: string[]; payload: Payload }>>();
  let unlinkedOptionRows = 0;
  for (const row of optionRows) {
    const p = object(row.payload);
    let linkedServiceId: number | null = null;
    let linkedBy: string | null = null;
    for (const [serviceId, ids] of templateIdsByService) {
      const key = optionLink(p, ids, serviceId);
      if (key) { linkedServiceId = serviceId; linkedBy = key; break; }
    }
    if (linkedServiceId === null) { unlinkedOptionRows++; continue; }
    const list = optionsByService.get(linkedServiceId) ?? [];
    list.push({ sourcePrimaryKey: row.sourcePrimaryKey, linkedBy, values: optionValues(p), payload: p });
    optionsByService.set(linkedServiceId, list);
  }

  const targetCandidates = catalogue.flatMap(target => {
    if (target.serviceType !== 'lab_test' || !target.LabTestTemplate?.isActive) return [];
    return [{
      id: target.id, code: target.code, name: target.name, serviceType: target.serviceType,
      templateName: target.LabTestTemplate.name, investigationCode: target.LabTestTemplate.investigationCode,
      specimenType: target.LabTestTemplate.specimenType,
      components: fields(target.LabTestTemplate.resultTemplate),
      normalRangeTemplate: target.LabTestTemplate.normalRangeTemplate,
    }];
  });

  const services = serviceRows.flatMap(row => {
    const p = object(row.payload);
    const id = asInt(first(p, ['Service_ID', 'ServiceId', 'service_id'])) ?? asInt(row.sourcePrimaryKey);
    if (id === null) return [];
    const mapping = mappingById.get(id);
    const description = asText(first(p, ['Service_Description', 'Service_Name', 'Description', 'Name', 'service_description']))
      ?? mapping?.sourceDescription ?? 'Unknown description';
    const code = asText(first(p, ['Service_Code', 'ServiceCode', 'Code', 'service_code'])) ?? mapping?.sourceCode ?? null;
    const sourceComponents = componentsByService.get(id) ?? [];
    const sourceOptions = optionsByService.get(id) ?? [];
    const target = mapping?.targetServiceCatalogId
      ? catalogue.find(item => item.id === mapping.targetServiceCatalogId) ?? null
      : null;
    const legacyOptionValues = [...new Set(sourceOptions.flatMap(item => item.values))];

    const rankedCandidates = targetCandidates.map(candidate => {
      const matched = sourceComponents.map(source => {
        const rankedFields = candidate.components.map(field => {
          const nameScore = similarity(source.label, field.label);
          const unitMatch = unitCompatible(source.unit, field.unit);
          const typeMatch = source.fieldType && field.fieldType
            ? normalize(source.fieldType) === normalize(field.fieldType) : null;
          const score = nameScore * 0.65 + (unitMatch === true ? 0.2 : unitMatch === false ? -0.15 : 0)
            + (typeMatch === true ? 0.15 : typeMatch === false ? -0.1 : 0);
          return { field, nameScore: Math.round(nameScore * 100), unitMatch, typeMatch, score };
        }).sort((a, b) => b.score - a.score);
        const best = rankedFields[0];
        return {
          legacyComponent: source.label, legacyTemplateId: source.templateId,
          legacyUnit: source.unit, legacyNormalRange: source.normal, legacyFieldType: source.fieldType,
          bestTargetComponent: best ? {
            label: best.field.label, fieldName: best.field.fieldName, fieldType: best.field.fieldType,
            unit: best.field.unit, options: best.field.options,
            nameSimilarity: best.nameScore, unitCompatible: best.unitMatch, fieldTypeCompatible: best.typeMatch,
          } : null,
          componentScore: best ? Math.max(0, best.score) : 0,
        };
      });
      const matchedCount = matched.filter(m => m.bestTargetComponent && m.componentScore >= 0.45).length;
      const coverage = sourceComponents.length ? matchedCount / sourceComponents.length : 0;
      const componentCountRatio = sourceComponents.length && candidate.components.length
        ? Math.min(sourceComponents.length, candidate.components.length) / Math.max(sourceComponents.length, candidate.components.length) : 0;
      const avg = matched.length ? matched.reduce((sum, m) => sum + m.componentScore, 0) / matched.length : 0;
      const score = Math.round((coverage * 0.55 + componentCountRatio * 0.2 + avg * 0.25) * 100);
      return {
        target: { serviceCatalogId: candidate.id, code: candidate.code, name: candidate.name, templateName: candidate.templateName, specimenType: candidate.specimenType, componentCount: candidate.components.length },
        score, coveragePercent: Math.round(coverage * 100), componentCountRatio: Math.round(componentCountRatio * 100),
        matchedComponents: matchedCount, legacyComponentCount: sourceComponents.length,
        componentComparisons: matched,
        targetNormalRangeTemplate: candidate.normalRangeTemplate,
      };
    }).sort((a, b) => b.score - a.score).slice(0, 5);

    const targetServiceType = target?.serviceType ?? null;
    const assessment = mapping?.mappingStatus === 'retired' ? 'retired_legacy_service'
      : mapping?.mappingStatus === 'mapped' && targetServiceType && targetServiceType !== 'lab_test' ? 'non_lab_service'
      : mapping?.mappingStatus === 'mapped' ? 'existing_mapping_requires_review'
      : sourceComponents.length ? 'unmapped_with_result_components'
      : 'unmapped_without_result_components';
    return [{
      legacyService: {
        id, code, description, transactionCount: usage.get(id) ?? 0,
        componentCount: sourceComponents.length, optionRowCount: sourceOptions.length,
        optionsEvidence: sourceOptions.slice(0, 30).map(item => ({
          sourcePrimaryKey: item.sourcePrimaryKey, linkedBy: item.linkedBy, values: item.values, payload: item.payload,
        })),
        legacyComponents: sourceComponents.map(component => ({
          templateId: component.templateId, label: component.label, unit: component.unit,
          normalRange: component.normal, fieldType: component.fieldType, raw: component.raw,
        })),
        optionsLinkage: sourceOptions.length ? 'linked_by_matching_template_or_service_id' : 'no_linked_option_rows_found',
        mapping: mapping ? {
          status: mapping.mappingStatus, targetServiceCatalogId: mapping.targetServiceCatalogId, notes: mapping.mappingNotes,
        } : { status: 'no_mapping_record', targetServiceCatalogId: null, notes: null },
      },
      currentTarget: target ? {
        code: target.code, name: target.name, serviceType: target.serviceType, isActive: target.isActive,
        labTemplate: target.LabTestTemplate ? {
          name: target.LabTestTemplate.name, investigationCode: target.LabTestTemplate.investigationCode,
          specimenType: target.LabTestTemplate.specimenType, isActive: target.LabTestTemplate.isActive,
          components: fields(target.LabTestTemplate.resultTemplate),
          normalRangeTemplate: target.LabTestTemplate.normalRangeTemplate,
        } : null,
      } : null,
      assessment,
      candidateTargets: sourceComponents.length ? rankedCandidates : [],
    }];
  }).sort((a, b) => b.legacyService.transactionCount - a.legacyService.transactionCount || a.legacyService.id - b.legacyService.id);

  const assessmentCounts = services.reduce<Record<string, number>>((counts, service) => {
    counts[service.assessment] = (counts[service.assessment] ?? 0) + 1;
    return counts;
  }, {});
  const report = {
    generatedAt: new Date().toISOString(),
    source: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, sourceSchema: SOURCE_SCHEMA },
    archive: {
      serviceDefinitionRows: serviceRows.length, attendanceServiceRows: attendanceRows.length,
      resultTemplateRows: templateRows.length, resultOptionRows: optionRows.length,
      optionRowsNotSafelyLinked: unlinkedOptionRows,
    },
    note: 'READ-ONLY clinical mapping review. Includes every archived Service_List definition, including unmapped services. Candidate ranking uses result component structure first; names are secondary. Units and field types are comparison evidence, not clinical approval. Legacy normal ranges and options are preserved for reviewer inspection. Options are attached only when a template/service identifier is explicitly present and matches; unmatched option rows remain counted but are not guessed into a service. Specimen type is shown from the target; legacy specimen evidence must be reviewed in the raw component/source data. No mappings, catalogue records, archived payloads or operational HMS records are changed.',
    serviceCount: services.length,
    assessmentCounts,
    services,
  };
  const outputPath = resolve(process.cwd(), process.argv[2] ?? 'tmp/legacy-clinical-template-mapping-review.json');
  await mkdir(resolve(outputPath, '..'), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log('COMPLETE LEGACY CLINICAL TEMPLATE MAPPING REPORT (READ ONLY)');
  console.log(JSON.stringify({
    outputPath, serviceCount: services.length, assessmentCounts,
    servicesWithTemplateComponents: services.filter(s => s.legacyService.componentCount > 0).length,
    servicesWithCandidateTargets: services.filter(s => s.candidateTargets.length > 0).length,
    resultOptionRows: optionRows.length, optionRowsNotSafelyLinked: unlinkedOptionRows,
  }, null, 2));
  console.log('No database records were changed.');
}

main().catch(error => {
  console.error('Legacy clinical template mapping report failed:', error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
