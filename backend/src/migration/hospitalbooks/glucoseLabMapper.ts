import { LegacyRow, dateOf, field, isImplausibleDate, text } from './legacyRow';
import { resolveLegacyActorId } from './legacyActor';

export function chunkValues<T>(values: T[], size: number): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error('Batch size must be a positive integer');
  const chunks: T[][] = [];
  for (let index = 0; index < values.length; index += size) chunks.push(values.slice(index, index + size));
  return chunks;
}

const MIN_DATE = new Date('2020-09-01T00:00:00Z');
const DEFINITIONS = {
  '10': { name: 'RBS', templateCode: 'INVE46D', resultField: 'glucose_random', range: '3.9–11.1' },
  '11': { name: 'FBS', templateCode: 'INVE46F', resultField: 'glucose_fasting', range: '3.9–5.6' },
} as const;

export function planGlucoseLabs(input: {
  signs: LegacyRow[]; dates: LegacyRow[]; attendanceMap: Map<string, string>;
  attendanceDates: Map<string, Date>; templates: Map<string, { id: string }>;
  services: Map<string, string>; alreadyMapped: Map<string, string>;
  existing: Array<{ attendanceId: string; templateId: string; completedAt: Date | null; result: unknown }>;
  systemUserId: string; legacyUsers?: Map<string, string>; now: Date; newId: () => string;
}) {
  const dates = new Map<string, LegacyRow>(input.dates.map(d => [text(field(d, 'date_id')) ?? '', d] as const));
  const items: Array<{sourceKey:string;action:'create'|'already_imported'|'skipped';issues:string[];data:any|null}> = [];
  const decodeTable: Record<string, number> = { 'Vital_ID 10 RBS -> INVE46D': 0, 'Vital_ID 11 FBS -> INVE46F': 0 };
  const issueCounts: Record<string, number> = {};
  const count = (key: string) => { issueCounts[key] = (issueCounts[key] ?? 0) + 1; };
  for (const sign of input.signs) {
    const vitalId = text(field(sign, 'vital_id'));
    const definition = vitalId === '10' ? DEFINITIONS['10'] : vitalId === '11' ? DEFINITIONS['11'] : null;
    if (!definition) continue;
    const label = `Vital_ID ${vitalId} ${definition.name} -> ${definition.templateCode}`;
    decodeTable[label] = (decodeTable[label] ?? 0) + 1;
    const sourceKey = text(field(sign, 'sign_id'));
    if (!sourceKey) { count('missing_source_sign_id'); continue; }
    if (input.alreadyMapped.has(sourceKey)) {
      items.push({ sourceKey, action: 'already_imported', issues: [], data: null });
      continue;
    }
    const date = dates.get(text(field(sign, 'date_id')) ?? '');
    const legacyAttendance = date ? text(field(date, 'attendance_id')) : null;
    const attendanceId = legacyAttendance ? input.attendanceMap.get(legacyAttendance) : undefined;
    if (!attendanceId) {
      count('attendance_not_imported');
      items.push({ sourceKey, action: 'skipped', issues: ['attendance_not_imported'], data: null });
      continue;
    }
    const raw = text(field(sign, 'value'));
    const parsed = raw === null ? NaN : Number(raw.replace(',', '.'));
    if (!Number.isFinite(parsed)) {
      count('invalid_or_empty_glucose');
      items.push({ sourceKey, action: 'skipped', issues: ['invalid_or_empty_glucose'], data: null });
      continue;
    }
    const template = input.templates.get(definition.templateCode);
    if (!template) {
      count('target_lab_template_missing');
      items.push({ sourceKey, action: 'skipped', issues: ['target_lab_template_missing'], data: null });
      continue;
    }
    let recordedAt = dateOf(date ? field(date, 'value_date') : null);
    const issues: string[] = [];
    if (!recordedAt || isImplausibleDate(recordedAt, input.now, MIN_DATE)) {
      if (recordedAt) issues.push('implausible_reading_date');
      recordedAt = input.attendanceDates.get(attendanceId) ?? input.now;
      count('date_fallback');
    }
    const duplicate = input.existing.some(row =>
      row.attendanceId === attendanceId && row.templateId === template.id &&
      row.completedAt?.getTime() === recordedAt!.getTime() &&
      JSON.stringify(row.result) === JSON.stringify({ [definition.resultField]: parsed })
    );
    if (duplicate) {
      count('matching_existing_lab_result');
      items.push({ sourceKey, action: 'skipped', issues: ['matching_existing_lab_result'], data: null });
      continue;
    }
    items.push({
      sourceKey, action: 'create', issues,
      data: {
        id: input.newId(), attendanceId, templateId: template.id,
        serviceCatalogId: input.services.get(definition.templateCode) ?? null,
        status: 'completed', result: { [definition.resultField]: parsed },
        normalRange: definition.range, units: 'mmol/L',
        requestedAt: recordedAt, completedAt: recordedAt,
        notes: `Historical HospitalBooks ${definition.name} result; original value: ${raw} mmol/L; source Vital_ID: ${vitalId}; source sign_id: ${sourceKey}`,
        createdById: resolveLegacyActorId(sign, input.legacyUsers, input.systemUserId),
      },
    });
  }
  return {
    items, decodeTable,
    summary: {
      legacyGlucoseReadings: Object.values(decodeTable).reduce((a, b) => a + b, 0),
      create: items.filter(i => i.action === 'create').length,
      alreadyImported: items.filter(i => i.action === 'already_imported').length,
      skipped: items.filter(i => i.action === 'skipped').length,
      issueCounts,
    },
  };
}
