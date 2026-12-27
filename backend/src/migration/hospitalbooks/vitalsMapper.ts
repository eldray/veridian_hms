import { LegacyRow, dateOf, field, isImplausibleDate, text } from './legacyRow';
import { resolveLegacyActorId } from './legacyActor';

const LEGACY_SYSTEM_START = new Date('2020-09-01T00:00:00Z');

export type VitalField = 'systolic' | 'diastolic' | 'bp' | 'temperature' | 'pulse' | 'respiration' | 'spo2' | 'weight' | 'height' | 'bmi' | 'muac' | 'other';

/** Stable HospitalBooks Vital_ID mappings from the archived Vital_Signs lookup.
 * Names remain as a fallback for future/unknown IDs; known IDs never depend on labels.
 */
const LEGACY_VITAL_FIELDS: Record<string, VitalField> = {
  '1': 'weight',
  '2': 'bp',
  '3': 'temperature',
  '4': 'pulse',
  '5': 'respiration',
  '6': 'height',
  '7': 'systolic',
  '8': 'diastolic',
  '9': 'spo2',
  // RBS is not a field in Veridian's current Vitals model; retain it in notes.
  '10': 'other',
  '11': 'other',
};

export const APPROVED_LEGACY_VITAL_IDS = new Set(Object.keys(LEGACY_VITAL_FIELDS));

export function classifyVital(name: string | null): VitalField {
  const n = name ?? '';
  if (/systolic/i.test(n)) return 'systolic';
  if (/diastolic/i.test(n)) return 'diastolic';
  if (/blood\s*pressure|\bb\.?p\b/i.test(n)) return 'bp';
  if (/temp/i.test(n)) return 'temperature';
  if (/pulse|heart\s*rate/i.test(n)) return 'pulse';
  if (/resp/i.test(n)) return 'respiration';
  if (/spo2|sp02|oxygen|saturation/i.test(n)) return 'spo2';
  if (/bmi|body\s*mass/i.test(n)) return 'bmi';
  if (/muac|mid.?upper/i.test(n)) return 'muac';
  if (/fundal|symphysis/i.test(n)) return 'other';
  if (/weight|\bwt\b/i.test(n)) return 'weight';
  if (/height|length|\bht\b/i.test(n)) return 'height';
  return 'other';
}

// Ranges a real reading would fall in. Values outside are KEPT exactly as recorded and flagged for review.
const PLAUSIBLE: Partial<Record<VitalField, [number, number]>> = {
  temperature: [30, 45], pulse: [20, 260], respiration: [4, 100], spo2: [30, 100], weight: [0.3, 400], height: [20, 260], bmi: [5, 90], muac: [3, 60],
};

export type MappedVitals = {
  id: string; attendanceId: string; patientId: string; bloodPressure: string | null; temperature: number | null; pulse: number | null; respiration: number | null;
  spo2: number | null; weight: number | null; height: number | null; bmi: number | null; muac: number | null; notes: string | null;
  recordedById: string; recordedAt: Date; createdAt: Date;
};
export type PlannedVitals = { sourceKey: string; action: 'create' | 'already_imported' | 'skipped'; data: MappedVitals | null; issues: string[] };
export type VitalsPlan = {
  items: PlannedVitals[];
  decodeTable: Record<string, number>;
  summary: { lookupRows: number; unapprovedLookupIds: string[]; legacyReadings: number; legacyValues: number; create: number; alreadyImported: number; skipped: number; issueCounts: Record<string, number> };
};

const num = (v: string | null): number | null => {
  if (v === null) return null;
  const m = /^-?\d+(\.\d+)?/.exec(v.replace(',', '.').trim());
  return m ? Number(m[0]) : null;
};

export function planVitals(input: {
  vitalList: LegacyRow[]; dates: LegacyRow[]; signs: LegacyRow[];
  attendanceMap: Map<string, string>; attendancePatient: Map<string, string>; attendanceDates: Map<string, Date>;
  alreadyMapped: Map<string, string>; systemUserId: string; legacyUsers?: Map<string, string>; now: Date; newId: () => string;
}): VitalsPlan {
  const issueCounts: Record<string, number> = {};
  const count = (i: string) => { issueCounts[i] = (issueCounts[i] || 0) + 1; };
  const decodeTable: Record<string, number> = {};
  const vitalInfo = new Map<string, { name: string; unit: string | null; field: VitalField }>();
  for (const v of input.vitalList) {
    const id = text(field(v, 'Vital_ID')); if (!id) continue;
    const name = text(field(v, 'Name')) ?? `vital ${id}`;
    const unit = text(field(v, 'Unit'));
    const mappedField = LEGACY_VITAL_FIELDS[id] ?? classifyVital(name);
    vitalInfo.set(id, { name, unit, field: mappedField });
    const decodeKey = `ID ${id}: ${name}${unit ? ` (${unit})` : ''} -> ${mappedField}`;
    decodeTable[decodeKey] = 0;
  }
  const signsByDate = new Map<string, LegacyRow[]>();
  for (const s of input.signs) { const d = text(field(s, 'date_id')); if (d) { const list = signsByDate.get(d) ?? []; list.push(s); signsByDate.set(d, list); } }

  const items: PlannedVitals[] = [];
  for (const d of input.dates) {
    const key = text(field(d, 'date_id'));
    if (!key) { count('reading_missing_id'); continue; }
    if (input.alreadyMapped.has(key)) { items.push({ sourceKey: key, action: 'already_imported', data: null, issues: [] }); continue; }
    const legacyAtt = text(field(d, 'attendance_id'));
    const attendanceId = legacyAtt ? input.attendanceMap.get(legacyAtt) : undefined;
    const patientId = attendanceId ? input.attendancePatient.get(attendanceId) : undefined;
    if (!attendanceId || !patientId) { count('attendance_not_imported'); items.push({ sourceKey: key, action: 'skipped', data: null, issues: ['attendance_not_imported'] }); continue; }

    const issues: string[] = [];
    const values: Partial<Record<VitalField, number>> = {};
    let bp: string | null = null;
    let systolicUnit: string | null = null;
    let diastolicUnit: string | null = null;
    const notes: string[] = [];
    for (const s of signsByDate.get(key) ?? []) {
      const info = vitalInfo.get(text(field(s, 'vital_id')) ?? '');
      const raw = text(field(s, 'value'));
      if (!info) {
        issues.push('unknown_vital'); count('unknown_vital');
        const unknownId = text(field(s, 'vital_id')) ?? 'missing';
        const decodeKey = `ID ${unknownId}: not found in Vital_Signs lookup -> review`;
        decodeTable[decodeKey] = (decodeTable[decodeKey] || 0) + 1;
        if (raw) notes.push(`Vital ${unknownId}: ${raw}`);
        continue;
      }
      const decodeKey = `ID ${text(field(s, 'vital_id'))}: ${info.name}${info.unit ? ` (${info.unit})` : ''} -> ${info.field}`;
      decodeTable[decodeKey] = (decodeTable[decodeKey] || 0) + 1;
      if (raw === null || raw === '') continue;
      // FBS/RBS are imported as laboratory results by the dedicated glucose phase, never duplicated in vital notes.
      if (['10', '11'].includes(text(field(s, 'vital_id')) ?? '')) continue;
      if (info.field === 'bp' && /^\d{2,3}\s*\/\s*\d{2,3}$/.test(raw)) { bp = raw.replace(/\s+/g, ''); continue; }
      const parsed = num(raw);
      if (info.field === 'other' || parsed === null) {
        if (parsed === null && info.field !== 'other') { issues.push('non_numeric_value'); count('non_numeric_value'); }
        notes.push(`${info.name}: ${raw}${info.unit ? ` ${info.unit}` : ''}`);
        continue;
      }
      if (info.field === 'bp') { notes.push(`${info.name}: ${raw}`); continue; }
      // Veridian stores pulse and respiration as integers. Preserve fractional legacy values in notes
      // rather than passing a float to Prisma or silently rounding clinical data.
      if ((info.field === 'pulse' || info.field === 'respiration') && !Number.isInteger(parsed)) {
        issues.push(`fractional_${info.field}`); count(`fractional_${info.field}`);
        notes.push(`${info.name}: ${raw}${info.unit ? ` ${info.unit}` : ''}`);
        continue;
      }
      const range = PLAUSIBLE[info.field];
      if (range && (parsed < range[0] || parsed > range[1])) {
        // Quarantine clinically implausible values from structured fields. Keep the
        // exact source value/unit in notes and retain the issue for manual review.
        issues.push(`implausible_${info.field}`);
        count(`implausible_${info.field}`);
        notes.push(`${info.name}: ${raw}${info.unit ? ` ${info.unit}` : ''}`);
        continue;
      }
      if (info.field === 'systolic') systolicUnit = info.unit;
      if (info.field === 'diastolic') diastolicUnit = info.unit;
      values[info.field] = parsed;
    }
    if (!bp && values.systolic !== undefined && values.diastolic !== undefined) bp = `${values.systolic}/${values.diastolic}`;
    else if (values.systolic !== undefined || values.diastolic !== undefined) {
      const systolic = values.systolic === undefined ? '?' : `${values.systolic}${systolicUnit ? ` ${systolicUnit}` : ''}`;
      const diastolic = values.diastolic === undefined ? '?' : `${values.diastolic}${diastolicUnit ? ` ${diastolicUnit}` : ''}`;
      notes.push(`Blood pressure part: ${systolic} / ${diastolic}`);
      issues.push('incomplete_blood_pressure'); count('incomplete_blood_pressure');
    }

    const visitDate = input.attendanceDates.get(attendanceId) ?? input.now;
    let recordedAt = dateOf(field(d, 'value_date'));
    if (!recordedAt || isImplausibleDate(recordedAt, input.now, LEGACY_SYSTEM_START)) { if (recordedAt) { issues.push('implausible_reading_date'); count('implausible_reading_date'); } recordedAt = visitDate; }
    const hasAnything = bp || notes.length || ['temperature', 'pulse', 'respiration', 'spo2', 'weight', 'height', 'bmi', 'muac'].some(f => (values as any)[f] !== undefined);
    if (!hasAnything) { count('empty_reading'); items.push({ sourceKey: key, action: 'skipped', data: null, issues: [...issues, 'empty_reading'] }); continue; }
    const created = dateOf(field(d, 'created_on'));
    items.push({
      sourceKey: key, action: 'create', issues,
      data: {
        id: input.newId(), attendanceId, patientId, bloodPressure: bp, temperature: values.temperature ?? null, pulse: values.pulse ?? null, respiration: values.respiration ?? null,
        spo2: values.spo2 ?? null, weight: values.weight ?? null, height: values.height ?? null, bmi: values.bmi ?? null, muac: values.muac ?? null,
        notes: notes.length ? notes.join('; ') : null, recordedById: resolveLegacyActorId(d, input.legacyUsers, input.systemUserId), recordedAt,
        createdAt: created && !isImplausibleDate(created, input.now, LEGACY_SYSTEM_START) ? created : recordedAt,
      },
    });
  }
  const tally = (a: string) => items.filter(i => i.action === a).length;
  return { items, decodeTable, summary: { lookupRows: input.vitalList.length, unapprovedLookupIds: input.vitalList.map(v => text(field(v, 'Vital_ID'))).filter((id): id is string => !!id && !APPROVED_LEGACY_VITAL_IDS.has(id)), legacyReadings: input.dates.length, legacyValues: input.signs.length, create: tally('create'), alreadyImported: tally('already_imported'), skipped: tally('skipped'), issueCounts } };
}
