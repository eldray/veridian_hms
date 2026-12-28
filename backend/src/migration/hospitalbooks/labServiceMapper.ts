import { LegacyRow, dateOf, field, isImplausibleDate, text } from './legacyRow';
import { resolveLegacyActorId } from './legacyActor';

const MIN_DATE = new Date('2020-09-01T00:00:00Z');

/**
 * Owner-confirmed legacy result component -> Veridian result field. Only these pairs are placed into structured
 * fields. Every other legacy value is kept, exactly as typed, in result.legacy_values. Nothing is converted.
 */
export const CONFIRMED_FIELD_MATCHES: Record<string, Record<string, string>> = {
  '615': { 'total protein': 'total_protein', albumin: 'albumin', globulins: 'globulin', 'total bilirubin': 'total_bilirubin', 'bilirubin direct': 'direct_bilirubin', 'bilirubin indirect': 'indirect_bilirubin', 'alt/gpt': 'alt', 'ast/got': 'ast', 'alkaline phosp.': 'alp', 'gamma gt': 'ggt' },
  '613': { creatinine: 'creatinine', urea: 'urea' },
  '644': { sodium: 'sodium', potassium: 'potassium', chloride: 'chloride' },
  '733': {
    hbsag: 'hbsag',
    hbsab: 'anti_hbs',
    hbeag: 'hbeag',
    hbeab: 'anti_hbe',
    hbcab: 'anti_hbc',
    'hepatitis b surface antigen (hbsag)': 'hbsag',
    'hepatitis b surface antibody (hbsab)': 'anti_hbs',
    'hepatitis b envelope antigen (hbeag)': 'hbeag',
    'hepatitis b envelope antibody (hbeab)': 'anti_hbe',
    'hepatitis b core antibody (hbcab)': 'anti_hbc',
  },
  '605': { retroscreen: 'hiv_screening' },
  '650': { 'ck - mb': 'ck_mb', 'ck - nac': 'ck_total', ldh: 'ldh' },
};

export const normalizeLabel = (label: string | null | undefined) => (label ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

export type LabTarget = {
  templateId: string; serviceCatalogId: string; investigationCode: string; description: string;
  fields: Array<{ fieldName: string; fieldType: string; options?: string[] }>;
};

const STRICT_NUMBER = /^-?\d+(\.\d+)?$/;

/** Empty legacy result rows are archive evidence, not completed clinical results. */
export function hasRecordedLabResult(values: Array<Record<string, string | null>>): boolean {
  return values.some(entry => (entry.value ?? '').trim().length > 0);
}

export function planLabServices(input: {
  lines: LegacyRow[]; results: LegacyRow[]; resultTemplates: LegacyRow[];
  attendanceMap: Map<string, string>; attendanceDates: Map<string, Date>;
  targets: Map<string, LabTarget>; alreadyMapped: Map<string, string>;
  /** `${attendanceId}|${templateId}` of lab tests already created by the glucose-labs phase. */
  existingGlucose: Set<string>; glucoseTemplateIds: Set<string>;
  systemUserId: string; legacyUsers?: Map<string, string>; now: Date; newId: () => string;
}) {
  const templateInfo = new Map(input.resultTemplates.map(t => [text(field(t, 'template_id')) ?? '', {
    label: text(field(t, 'description')), normal: text(field(t, 'normal')), units: text(field(t, 'units')),
  }] as const));
  const resultsByLine = new Map<string, LegacyRow[]>();
  for (const r of input.results) {
    const key = text(field(r, 'attendance_service_id'));
    if (!key) continue;
    const list = resultsByLine.get(key) ?? []; list.push(r); resultsByLine.set(key, list);
  }
  const items: Array<{ sourceKey: string; action: 'create' | 'already_imported' | 'skipped'; issues: string[]; data: any | null }> = [];
  const issueCounts: Record<string, number> = {};
  const count = (k: string) => { issueCounts[k] = (issueCounts[k] ?? 0) + 1; };
  let notLab = 0; let resultsPlaced = 0; let resultsKeptLegacy = 0; let selectKeptLegacy = 0; let numberKeptLegacy = 0;
  const skippedTemplates: Record<string, number> = {};

  for (const line of input.lines) {
    const serviceId = text(field(line, 'service_id'));
    const target = serviceId ? input.targets.get(serviceId) : undefined;
    if (!target) { notLab++; continue; }
    const sourceKey = text(field(line, 'attendance_service_id'));
    if (!sourceKey) { count('missing_source_line_id'); continue; }
    if (input.alreadyMapped.has(sourceKey)) { items.push({ sourceKey, action: 'already_imported', issues: [], data: null }); continue; }
    const legacyAttendance = text(field(line, 'attendance_id'));
    const attendanceId = legacyAttendance ? input.attendanceMap.get(legacyAttendance) : undefined;
    if (!attendanceId) { count('attendance_not_imported'); items.push({ sourceKey, action: 'skipped', issues: ['attendance_not_imported'], data: null }); continue; }
    if (input.glucoseTemplateIds.has(target.templateId) && input.existingGlucose.has(`${attendanceId}|${target.templateId}`)) {
      count('glucose_already_imported_from_vitals'); items.push({ sourceKey, action: 'skipped', issues: ['glucose_already_imported_from_vitals'], data: null }); continue;
    }
    const issues: string[] = [];
    let requestedAt = dateOf(field(line, 'service_dt'));
    if (!requestedAt || isImplausibleDate(requestedAt, input.now, MIN_DATE)) {
      if (requestedAt) issues.push('implausible_service_date');
      requestedAt = input.attendanceDates.get(attendanceId) ?? input.now; count('date_fallback');
    }
    const confirmed = CONFIRMED_FIELD_MATCHES[serviceId!] ?? {};
    const fieldByName = new Map(target.fields.map(f => [f.fieldName, f] as const));
    const structured: Record<string, string | number> = {};
    const legacyValues: Array<Record<string, string | null>> = [];
    let lastResultAt: Date | null = null;
    for (const row of resultsByLine.get(sourceKey) ?? []) {
      const value = text(field(row, 'result'));
      const info = templateInfo.get(text(field(row, 'template_id')) ?? '');
      const label = info?.label ?? null;
      const resultAt = dateOf(field(row, 'result_dt'));
      if (resultAt && !isImplausibleDate(resultAt, input.now, MIN_DATE) && (!lastResultAt || resultAt > lastResultAt)) lastResultAt = resultAt;
      const targetField = label ? fieldByName.get(confirmed[normalizeLabel(label)] ?? '') : undefined;
      let placed = false;
      if (targetField && value !== null && !(targetField.fieldName in structured)) {
        if (targetField.fieldType === 'number') {
          const parsed = value.replace(',', '.').trim();
          if (STRICT_NUMBER.test(parsed)) { structured[targetField.fieldName] = Number(parsed); placed = true; } else numberKeptLegacy++;
        } else if (targetField.fieldType === 'select') {
          const option = targetField.options?.find(o => o.toLowerCase() === value.trim().toLowerCase());
          if (option) { structured[targetField.fieldName] = option; placed = true; } else selectKeptLegacy++;
        }
      }
      if (placed) resultsPlaced++; else resultsKeptLegacy++;
      // Always keep the original wording, unit and range text, even where a structured field was filled.
      legacyValues.push({
        component: label, value, normal: text(field(row, 'normal')) ?? info?.normal ?? null, units: info?.units ?? null,
        comments: text(field(row, 'comments')), resultDate: resultAt ? resultAt.toISOString() : null,
        resultId: text(field(row, 'result_id')), templateId: text(field(row, 'template_id')),
      });
    }
    const lineResult = text(field(line, 'result'));
    if (lineResult) legacyValues.push({ component: 'Service line result', value: lineResult, normal: text(field(line, 'normal')), remarks: text(field(line, 'remarks')) } as any);
    const hasResult = hasRecordedLabResult(legacyValues);
    const lineResultDate = dateOf(field(line, 'result_date'));
    const completedAt = hasResult ? (lastResultAt ?? (lineResultDate && !isImplausibleDate(lineResultDate, input.now, MIN_DATE) ? lineResultDate : requestedAt)) : null;
    if (!hasResult) count('no_result_recorded');
    items.push({
      sourceKey, action: 'create', issues,
      data: {
        id: input.newId(), attendanceId, templateId: target.templateId, serviceCatalogId: target.serviceCatalogId,
        // A line with no recorded result is kept as cancelled so it never appears on today's lab worklists.
        status: hasResult ? 'completed' : 'cancelled',
        result: hasResult ? { ...structured, legacy_values: legacyValues } : null,
        requestedAt, completedAt,
        notes: `Historical HospitalBooks service line ${sourceKey} (${target.description}; legacy service ${serviceId})${hasResult ? '' : '; no result was recorded in the old system'}`,
        createdById: resolveLegacyActorId(line, input.legacyUsers, input.systemUserId),
      },
    });
  }
  return {
    items,
    summary: {
      labLines: items.length, create: items.filter(i => i.action === 'create').length,
      alreadyImported: items.filter(i => i.action === 'already_imported').length,
      skipped: items.filter(i => i.action === 'skipped').length, notLabServiceLines: notLab,
      resultsPlacedInFields: resultsPlaced, resultsKeptAsLegacyText: resultsKeptLegacy,
      selectValuesKeptAsLegacyText: selectKeptLegacy, numberValuesKeptAsLegacyText: numberKeptLegacy, issueCounts, skippedTemplates,
    },
  };
}
