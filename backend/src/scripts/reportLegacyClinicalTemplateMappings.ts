import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';
const SOURCE_SCHEMA = 'dbo';
// Always review one completed archive snapshot; pass --run-key=<key> to inspect another.
const RUN_KEY = process.argv.find(arg => arg.startsWith('--run-key='))?.slice('--run-key='.length)
  ?? 'hospitalbooks-recopy-2026-12-17';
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
const CLINICAL_LABEL_SYNONYMS: Record<string, string> = {
  'pus cells': 'white blood cells',
  'pus cell': 'white blood cells',
  'wbc': 'white blood cells',
  'white blood cell': 'white blood cells',
  'red blood cell': 'red blood cells',
  'rbc': 'red blood cells',
  'hgb': 'haemoglobin',
  'haemoglobin': 'haemoglobin',
  'hemoglobin': 'haemoglobin',
  'plt': 'platelet count',
  'platelets': 'platelet count',
  'platelet': 'platelet count',
};
function clinicalLabelKey(value: unknown): string {
  const key = normalize(value);
  return CLINICAL_LABEL_SYNONYMS[key] ?? key;
}
function similarity(a: unknown, b: unknown): number {
  const leftKey = clinicalLabelKey(a), rightKey = clinicalLabelKey(b);
  if (leftKey && rightKey && leftKey === rightKey) return 1;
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
    const rawOptions = first(item, ['options', 'optionValues', 'allowedValues']);
    return [{
      label,
      fieldName: asText(item.fieldName),
      fieldType: asText(first(item, ['fieldType', 'dataType', 'type'])),
      unit: asText(first(item, ['unit', 'units'])),
      normal: asText(first(item, ['normalRange', 'normal_range', 'normal', 'referenceRange'])),
      options: Array.isArray(rawOptions) ? rawOptions.map(String) : [],
    }];
  });
}

function optionSimilarity(a: unknown[], b: unknown[]): number | null {
  if (!a.length || !b.length) return null;
  const left = new Set(a.map(value => normalize(value)).filter(Boolean));
  const right = new Set(b.map(value => normalize(value)).filter(Boolean));
  if (!left.size || !right.size) return null;
  let overlap = 0;
  for (const value of left) if (right.has(value)) overlap++;
  return overlap / (left.size + right.size - overlap);
}

function componentPairScore(source: { label: string; unit: string | null; normal: string | null; fieldType: string | null; options?: string[] },
  target: { label: string; unit: string | null; normal?: string | null; fieldType: string | null; options: string[] }) {
  const name = similarity(source.label, target.label);
  const unit = unitCompatible(source.unit, target.unit);
  const sourceType = normalize(source.fieldType), targetType = normalize(target.fieldType);
  const type = sourceType && targetType ? sourceType === targetType : null;
  const options = optionSimilarity(source.options ?? [], target.options);
  const sourceNormal = normalize(source.normal), targetNormal = normalize(target.normal);
  const normal = sourceNormal && targetNormal ? sourceNormal === targetNormal : null;
  const evidence: Array<{ weight: number; score: number }> = [];
  if (source.label && target.label) evidence.push({ weight: 0.25, score: name });
  if (unit !== null) evidence.push({ weight: 0.25, score: unit ? 1 : 0 });
  if (type !== null) evidence.push({ weight: 0.15, score: type ? 1 : 0 });
  if (options !== null) evidence.push({ weight: 0.20, score: options });
  if (normal !== null) evidence.push({ weight: 0.15, score: normal ? 1 : 0 });
  const weight = evidence.reduce((sum, item) => sum + item.weight, 0);
  const score = weight ? evidence.reduce((sum, item) => sum + item.weight * item.score, 0) / weight : 0;
  return { score, nameSimilarity: Math.round(name * 100),
    clinicalSynonymMatch: Boolean(clinicalLabelKey(source.label) && clinicalLabelKey(source.label) === clinicalLabelKey(target.label) && normalize(source.label) !== normalize(target.label)),
    unitMatch: unit, typeMatch: type,
    optionSimilarity: options === null ? null : Math.round(options * 100), normalRangeMatch: normal };
}

function isJunkComponentLabel(value: unknown): boolean {
  const label = normalize(value);
  return !label || ['.', '..', '-', '--', 'na', 'n a', 'n a.', 'unknown', 'null'].includes(label);
}
function assignComponents(source: Array<{ label: string; templateId: string; unit: string | null; normal: string | null; fieldType: string | null; options?: string[] }>,
  target: Array<{ label: string; fieldName: string | null; fieldType: string | null; unit: string | null; normal?: string | null; options: string[] }>) {
  const eligibleSource = source.map((item, sourceIndex) => ({ item, sourceIndex })).filter(entry => !isJunkComponentLabel(entry.item.label));
  const pairs = eligibleSource.flatMap(({ item, sourceIndex }) => target.map((field, targetIndex) => ({
    sourceIndex, targetIndex, evidence: componentPairScore(item, field),
  }))).filter(pair => pair.evidence.score >= 0.45)
    .sort((a, b) => b.evidence.score - a.evidence.score);
  const usedSource = new Set<number>(), usedTarget = new Set<number>();
  const selected = new Map<number, { targetIndex: number; evidence: ReturnType<typeof componentPairScore> }>();
  for (const pair of pairs) {
    if (usedSource.has(pair.sourceIndex) || usedTarget.has(pair.targetIndex)) continue;
    usedSource.add(pair.sourceIndex);
    usedTarget.add(pair.targetIndex);
    selected.set(pair.sourceIndex, { targetIndex: pair.targetIndex, evidence: pair.evidence });
  }
  const comparisons = source.map((item, index) => {
    const match = selected.get(index);
    const field = match ? target[match.targetIndex] : null;
    const excludedAsJunk = isJunkComponentLabel(item.label);
    return {
      legacyComponent: item.label, legacyTemplateId: item.templateId,
      matchStatus: excludedAsJunk ? 'excluded_invalid_or_junk_label' : match ? 'matched' : 'unmatched',
      legacyUnit: item.unit, legacyNormalRange: item.normal, legacyFieldType: item.fieldType,
      bestTargetComponent: field ? {
        label: field.label, fieldName: field.fieldName, fieldType: field.fieldType,
        unit: field.unit, options: field.options,
        nameSimilarity: match!.evidence.nameSimilarity,
        clinicalSynonymMatch: match!.evidence.clinicalSynonymMatch,
        unitCompatible: match!.evidence.unitMatch,
        fieldTypeCompatible: match!.evidence.typeMatch,
        optionSimilarity: match!.evidence.optionSimilarity,
        normalRangeMatch: match!.evidence.normalRangeMatch,
      } : null,
      componentScore: match ? Math.round(match.evidence.score * 100) / 100 : 0,
    };
  });
  const matchedCount = selected.size;
  const eligibleSourceCount = eligibleSource.length;
  const excludedSourceComponents = source.filter(item => isJunkComponentLabel(item.label)).map(item => item.label);
  const unmatchedSourceComponents = comparisons.filter(item => item.matchStatus === 'unmatched').map(item => item.legacyComponent);
  const coverage = eligibleSourceCount ? matchedCount / eligibleSourceCount : 0;
  const countRatio = eligibleSourceCount && target.length
    ? Math.min(eligibleSourceCount, target.length) / Math.max(eligibleSourceCount, target.length) : 0;
  const average = matchedCount
    ? [...selected.values()].reduce((sum, item) => sum + item.evidence.score, 0) / matchedCount : 0;
  const score = Math.round((coverage * 0.55 + average * 0.30 + countRatio * 0.15) * 100);
  return { comparisons, matchedCount, eligibleSourceCount, excludedSourceComponents, unmatchedSourceComponents,
    coverage, countRatio, score, unmatchedTargetComponents: target
      .filter((_, index) => !usedTarget.has(index)).map(field => field.label) };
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
function billingOnlyReason(description: string): string | null {
  const text = normalize(description);
  if (/consumables? per day|daily bundled consumables|consumables? daily|bed fee per day|ward fee per day/.test(text)) {
    return 'Bundled or daily consumables/bed charge; billing-only and not an individual clinical investigation.';
  }
  if (/specialist consultation|consultation fee|doctor consultation|registration fee|admission fee/.test(text)) {
    return 'Administrative or consultation charge; not a laboratory investigation.';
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

type EvidenceDecision = { decision: string; mappingAction: string; resultHandling: string; rationale: string };

const EVIDENCE_BASED_DECISIONS: Record<number, EvidenceDecision> = {
  630: { decision: 'manual_review_template_conflict', mappingAction: 'preserve_existing_H_pylori_stool_target_and_keep_mapping_in_review', resultHandling: 'do_not_convert_generic_positive_results_from_STOOL_OCCULT_BLOOD_template', rationale: 'The service is named H. pylori stool, but its 40 archived results use its own template labelled STOOL OCCULT BLOOD with only a generic positive option. This does not prove H. pylori-specific results.' },
  698: { decision: 'approved_malaria_microscopy_mapping', mappingAction: 'approved_retain_current_Malaria_Parasite_Test_target', resultHandling: 'preserve_single_legacy_result_value; do_not_infer_species_density_stages_or_gametocytes', rationale: 'The 9,347 results are genuine blood-film malaria microscopy values, including parasite-density text. The target has additional structured fields that cannot safely be populated from one legacy free-text value.' },
  730: { decision: 'approved_automated_FBC_mapping', mappingAction: 'approved_retain_current_automated_FBC_target', resultHandling: 'map_only_the_14_historical_parameters;_leave_target_only_parameters_blank', rationale: 'Fourteen service-owned numeric parameter templates have 122,572 result rows and correspond to an automated FBC panel. Do not fabricate RDW, MPV or differential fields absent from the legacy panel; legacy option rows are not reliable reference ranges.' },
  728: { decision: 'manual_review_Widal_marker_mismatch', mappingAction: 'keep_existing_mapping_in_review; do_not_approve_component_mapping', resultHandling: 'preserve_Paratyphi_O_and_H_as_their_own_historical_markers', rationale: 'The legacy panel records Salmonella Paratyphi O and H. The current target exposes S. typhi O/H and S. paratyphi AH/BH; these markers are not interchangeable.' },
  740: { decision: 'approved_urinalysis_mapping_with_partial_field_coverage', mappingAction: 'approved_retain_current_Urinalysis_Routine_target', resultHandling: 'map_only_supported_equivalent_fields; preserve_T_vaginalis_S_H_ova_and_Others_separately', rationale: 'The 24-field legacy routine urine panel broadly corresponds to urinalysis, but includes microscopy findings not represented as distinct target fields. Preserve these values and investigate dot/double-dot placeholder fields as data-entry artefacts.' },
  1430: { decision: 'approved_H_pylori_blood_antigen_mapping', mappingAction: 'approved_map_to_INVE621D_H_pylori_blood_antigen_not_stool', resultHandling: 'preserve_reactive_nonreactive_results_without_conversion', rationale: 'The legacy service and its 1,408 results identify a genuine H. pylori assay. The approved target is Helicobacter Pylori Blood Antigen (INVE621D), whose catalogue specimen is blood; the separate stool-antigen investigation remains distinct.' },
  614: { decision: 'approved_HBsAg_mapping_legacy_template_label_is_erroneous', mappingAction: 'approved_map_to_INVE63D_HBsAg_preserve_reactive_nonreactive_results', resultHandling: 'preserve_reactive_nonreactive_results; do_not_assign_HBsAg_without_marker_confirmation', rationale: 'The service is Hepatitis B Screening and values are reactive/non-reactive, but its owned template is labelled URIC ACID. This supports serological screening, not a confirmed exact marker.' },
  1539: { decision: 'approved_FBC_mapping_template_conflict_retained_as_source_evidence', mappingAction: 'approved_map_to_INVE52D_using_service_definition_no_results_or_template_import', resultHandling: 'no_archived_result_rows; preserve_service_and_attendance_history', rationale: 'The FBC service has no archived result rows and its linked template description identifies an abdominal/urological scan. The template cannot substantiate an FBC mapping.' },
  1535: { decision: 'approved_blood_film_malaria_mapping_template_conflict_retained_as_source_evidence', mappingAction: 'approved_map_to_INVE19D_using_service_definition_no_results_or_template_import', resultHandling: 'no_archived_result_rows; preserve_service_and_attendance_history', rationale: 'The blood film for malaria service has no archived result rows and its linked template description identifies an abdominal scan. The template cannot substantiate a malaria microscopy mapping.' },
};

function evidenceDecisionFor(serviceId: number): EvidenceDecision | null {
  return EVIDENCE_BASED_DECISIONS[serviceId] ?? null;
}

async function main() {
  const archiveTables = await prisma.legacyArchiveTable.findMany({
    where: {
      sourceSchema: SOURCE_SCHEMA,
      sourceTable: { in: ['Service_List', 'Attendance_Service', 'service_result_templates', 'service_result_options'] },
      run: { is: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, runKey: RUN_KEY, status: 'completed' } },
      status: 'completed',
    },
    select: { id: true, sourceTable: true, expectedCount: true, archivedCount: true },
  });
  const tableIds = (name: string) => archiveTables.filter(t => t.sourceTable.toLowerCase() === name.toLowerCase()).map(t => t.id);
  const serviceTableIds = tableIds('Service_List');
  const attendanceTableIds = tableIds('Attendance_Service');
  const templateTableIds = tableIds('service_result_templates');
  const optionTableIds = tableIds('service_result_options');
  if (!serviceTableIds.length || !attendanceTableIds.length || !templateTableIds.length || !optionTableIds.length) {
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
    fieldType: string | null; options: string[]; raw: Payload;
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
      options: Array.isArray(first(p, ['options', 'option_values', 'allowed_values', 'Options']))
        ? (first(p, ['options', 'option_values', 'allowed_values', 'Options']) as unknown[]).map(String) : [],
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

    const nonClinicalReason = billingOnlyReason(description);
    const rankedCandidates = !nonClinicalReason && sourceComponents.length ? targetCandidates.map(candidate => {
      const assigned = assignComponents(sourceComponents, candidate.components);
      return {
        target: { serviceCatalogId: candidate.id, code: candidate.code, name: candidate.name, templateName: candidate.templateName, specimenType: candidate.specimenType, componentCount: candidate.components.length },
        score: assigned.score, coveragePercent: Math.round(assigned.coverage * 100),
        componentCountRatio: Math.round(assigned.countRatio * 100),
        matchedComponents: assigned.matchedCount, legacyComponentCount: sourceComponents.length,
        eligibleLegacyComponentCount: assigned.eligibleSourceCount,
        excludedLegacyComponents: assigned.excludedSourceComponents,
        unmatchedLegacyComponents: assigned.unmatchedSourceComponents,
        componentComparisons: assigned.comparisons,
        unmatchedTargetComponents: assigned.unmatchedTargetComponents,
        targetNormalRangeTemplate: candidate.normalRangeTemplate,
      };
    }).filter(candidate => candidate.matchedComponents > 0)
      .sort((a, b) => b.score - a.score).slice(0, 5) : [];

    const targetServiceType = target?.serviceType ?? null;
    const hasExistingMapping = mapping?.mappingStatus === 'mapped' || mapping?.mappingStatus === 'review';
    const assessment = mapping?.mappingStatus === 'retired' ? 'retired_legacy_service'
      : nonClinicalReason ? 'non_lab_service'
      : hasExistingMapping && targetServiceType && targetServiceType !== 'lab_test' ? 'non_lab_service'
      : mapping?.mappingStatus === 'mapped' ? 'approved_mapping'
      : mapping?.mappingStatus === 'review' ? 'existing_mapping_requires_review'
      : sourceComponents.length ? 'unmapped_with_result_components'
      : 'unmapped_without_result_components';
    const reviewDecision = assessment === 'retired_legacy_service' ? 'retain_retired_status'
      : assessment === 'non_lab_service' ? 'exclude_from_lab_template_mapping'
      : assessment === 'approved_mapping' ? 'retain_approved_mapping'
      : assessment === 'existing_mapping_requires_review' ? 'verify_existing_service_and_template_mapping'
      : rankedCandidates.length ? 'review_ranked_clinical_candidates_before_mapping'
      : sourceComponents.length ? 'review_template_and_consider_new_catalogue_item'
      : 'inspect_service_definition_before_classification';
    return [{
      legacyService: {
        id, code, description, transactionCount: usage.get(id) ?? 0,
        componentCount: sourceComponents.length, optionRowCount: sourceOptions.length,
        optionsEvidence: sourceOptions.slice(0, 30).map(item => ({
          sourcePrimaryKey: item.sourcePrimaryKey, linkedBy: item.linkedBy, values: item.values, payload: item.payload,
        })),
        legacyComponents: sourceComponents.map(component => ({
          templateId: component.templateId, label: component.label, unit: component.unit,
          normalRange: component.normal, fieldType: component.fieldType, options: component.options, raw: component.raw,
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
      reviewDecision,
      evidenceBasedReview: evidenceDecisionFor(id),
      classificationReason: nonClinicalReason,
      historicalResultConversion: {
        status: sourceComponents.length || sourceOptions.length ? 'review_required_before_structured_import' : 'no_legacy_result_component_evidence_in_archive',
        policy: 'preserve_original_values; normalize or populate structured target fields only after a separately reviewed conversion rule',
        legacyComponentCount: sourceComponents.length,
        legacyOptionRowCount: sourceOptions.length,
        distinctOptionValueCount: legacyOptionValues.length,
        sampleOptionValues: legacyOptionValues.slice(0, 20),
      },
      candidateTargets: sourceComponents.length && !nonClinicalReason ? rankedCandidates : [],
    }];
  }).sort((a, b) => b.legacyService.transactionCount - a.legacyService.transactionCount || a.legacyService.id - b.legacyService.id);

  const assessmentCounts = services.reduce<Record<string, number>>((counts, service) => {
    counts[service.assessment] = (counts[service.assessment] ?? 0) + 1;
    return counts;
  }, {});
  const reviewDecisionCounts = services.reduce<Record<string, number>>((counts, service) => {
    counts[service.reviewDecision] = (counts[service.reviewDecision] ?? 0) + 1;
    return counts;
  }, {});
  const report = {
    generatedAt: new Date().toISOString(),
    source: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, sourceSchema: SOURCE_SCHEMA, archiveRunKey: RUN_KEY },
    archive: {
      runKey: RUN_KEY, serviceDefinitionRows: serviceRows.length, attendanceServiceRows: attendanceRows.length,
      resultTemplateRows: templateRows.length, resultOptionRows: optionRows.length,
      optionRowsNotSafelyLinked: unlinkedOptionRows,
    },
    note: 'READ-ONLY clinical mapping review. Includes every archived Service_List definition. Candidate ranking uses one-to-one component assignment and a conservative clinical synonym dictionary (including PUS CELLS/WBC and RED BLOOD CELLS/RBC); synonym matches are explicitly labelled. Invalid placeholder component labels are excluded from coverage calculations but retained in the source evidence. Billing-only consultation/consumables charges are classified out of laboratory template matching. Unmatched legacy and target components are listed separately. Raw historical options/results are preserved as evidence only: no normalization or structured conversion is performed. Candidate rankings are screening evidence, not clinical approval; specimen type and clinical purpose require human review. No mappings, catalogue records, archived payloads or operational HMS records are changed.',
    serviceCount: services.length,
    assessmentCounts,
    reviewDecisionCounts,
    evidenceBasedDecisionCount: services.filter(service => service.evidenceBasedReview !== null).length,
    evidenceBasedDecisionIds: services.filter(service => service.evidenceBasedReview !== null).map(service => service.legacyService.id),
    services,
  };
  const outputPath = resolve(process.cwd(), process.argv[2] ?? 'tmp/legacy-clinical-template-mapping-review.json');
  await mkdir(resolve(outputPath, '..'), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log('COMPLETE LEGACY CLINICAL TEMPLATE MAPPING REPORT (READ ONLY)');
  console.log(JSON.stringify({
    outputPath, serviceCount: services.length, assessmentCounts, reviewDecisionCounts,
    servicesWithTemplateComponents: services.filter(s => s.legacyService.componentCount > 0).length,
    servicesWithCandidateTargets: services.filter(s => s.candidateTargets.length > 0).length,
    evidenceBasedDecisionCount: services.filter(s => s.evidenceBasedReview !== null).length,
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
