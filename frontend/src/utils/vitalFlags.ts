// Vital-sign thresholds shared by the nursing workspace's alert list and the tinted vitals tiles, so the
// two can never disagree.
//
// A reading that was not taken arrives from the API as `null` (the columns are nullable). It must be
// treated as "no reading", never as a number: `null < 35` is true in JavaScript, which used to raise a
// false "Hypothermia: null°C" alert for any patient whose temperature had not been recorded.

export type VitalLevel = 'warning' | 'critical';
export type VitalKey = 'bp' | 'temp' | 'pulse' | 'spo2';
export type VitalFlags = Partial<Record<VitalKey, VitalLevel>>;
export interface VitalAlert { level: VitalLevel; message: string; key: VitalKey; /** Short badge text, e.g. "High" or "Fever". */ tag: string }

/** A finite number, or null when the value is missing, blank or not numeric. */
export function toReading(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

const rank: Record<VitalLevel, number> = { warning: 1, critical: 2 };

export function evaluateVitals(vitals: any | null | undefined): { flags: VitalFlags; alerts: VitalAlert[] } {
  const flags: VitalFlags = {};
  const alerts: VitalAlert[] = [];
  if (!vitals) return { flags, alerts };

  const add = (key: VitalKey, level: VitalLevel, message: string, tag: string) => {
    alerts.push({ key, level, message, tag });
    if (!flags[key] || rank[level] > rank[flags[key] as VitalLevel]) flags[key] = level;
  };

  const bp = typeof vitals.bloodPressure === 'string' ? vitals.bloodPressure.trim() : '';
  const systolic = bp ? toReading(bp.split('/')[0]) : null;
  if (systolic !== null) {
    if (systolic >= 180) add('bp', 'critical', `Hypertensive crisis: BP ${bp}`, 'Crisis');
    else if (systolic >= 140) add('bp', 'warning', `High BP: ${bp}`, 'High');
    else if (systolic < 90) add('bp', 'warning', `Low BP: ${bp}`, 'Low');
  }

  const temperature = toReading(vitals.temperature);
  if (temperature !== null) {
    if (temperature >= 39.5) add('temp', 'critical', `High fever: ${temperature}°C`, 'High fever');
    else if (temperature >= 38) add('temp', 'warning', `Fever: ${temperature}°C`, 'Fever');
    else if (temperature < 35) add('temp', 'critical', `Hypothermia: ${temperature}°C`, 'Hypothermia');
  }

  const spo2 = toReading(vitals.spo2);
  if (spo2 !== null) {
    if (spo2 < 90) add('spo2', 'critical', `Critical SpO₂: ${spo2}%`, 'Critical');
    else if (spo2 < 94) add('spo2', 'warning', `Low SpO₂: ${spo2}%`, 'Low');
  }

  const pulse = toReading(vitals.pulse);
  if (pulse !== null) {
    if (pulse > 130) add('pulse', 'critical', `Severe tachycardia: ${pulse} bpm`, 'Very fast');
    else if (pulse > 100) add('pulse', 'warning', `Tachycardia: ${pulse} bpm`, 'Fast');
    else if (pulse < 50) add('pulse', 'warning', `Bradycardia: ${pulse} bpm`, 'Slow');
  }

  return { flags, alerts };
}

// ── Entry-form helpers ────────────────────────────────────────────────────
// The ranges below are the server's own (EncounterRepository.validateClinicalVitalValues), so a value the
// form accepts is a value the server accepts, and a typo is caught before saving, not after.

export interface VitalFormValues {
  systolic: string;
  diastolic: string;
  temperature: string;
  pulse: string;
  respiration: string;
  spo2: string;
  weight: string;
  height: string;
  muac: string;
  notes: string;
}

export type NumericVitalField = 'temperature' | 'pulse' | 'respiration' | 'spo2' | 'weight' | 'height' | 'muac';

export const VITAL_LIMITS: Record<NumericVitalField, { min: number; max: number; unit: string; integer?: boolean; label: string }> = {
  temperature: { min: 25, max: 45, unit: '°C', label: 'Temperature' },
  pulse: { min: 1, max: 300, unit: 'bpm', integer: true, label: 'Pulse' },
  respiration: { min: 1, max: 100, unit: '/min', integer: true, label: 'Respiration' },
  spo2: { min: 1, max: 100, unit: '%', label: 'SpO₂' },
  weight: { min: 0.1, max: 500, unit: 'kg', label: 'Weight' },
  height: { min: 10, max: 300, unit: 'cm', label: 'Height' },
  muac: { min: 1, max: 80, unit: 'cm', label: 'MUAC' },
};

export const emptyVitalValues = (): VitalFormValues => ({
  systolic: '', diastolic: '', temperature: '', pulse: '', respiration: '', spo2: '', weight: '', height: '', muac: '', notes: '',
});

export type VitalFormErrors = Partial<Record<keyof VitalFormValues, string>>;

/** Per-field problems, and whether any reading has been entered at all. */
export function validateVitalValues(values: VitalFormValues): { errors: VitalFormErrors; hasAny: boolean } {
  const errors: VitalFormErrors = {};
  let hasAny = false;

  (Object.keys(VITAL_LIMITS) as NumericVitalField[]).forEach((field) => {
    const raw = values[field].trim();
    if (raw === '') return;
    hasAny = true;
    const { min, max, unit, integer } = VITAL_LIMITS[field];
    const n = Number(raw);
    if (!Number.isFinite(n)) errors[field] = 'Enter a number';
    else if (field === 'temperature' && n >= 80 && n <= 113) errors[field] = 'Looks like °F. Enter °C (25–45)';
    else if (integer && !Number.isInteger(n)) errors[field] = 'Whole number only';
    else if (n < min || n > max) errors[field] = `Between ${min} and ${max} ${unit}`;
  });

  const sys = values.systolic.trim();
  const dia = values.diastolic.trim();
  if (sys !== '' || dia !== '') {
    hasAny = true;
    if (sys === '' || dia === '') {
      errors.diastolic = 'Enter both numbers';
    } else {
      const s = Number(sys);
      const d = Number(dia);
      if (s < 30 || s > 300) errors.systolic = 'Between 30 and 300';
      if (d < 20 || d > 200) errors.diastolic = 'Between 20 and 200';
      if (!errors.systolic && !errors.diastolic && d >= s) errors.diastolic = 'Must be lower than systolic';
    }
  }
  return { errors, hasAny };
}

/** The values as the API expects them: only readings that were entered, BP as "sys/dia". */
export function vitalValuesToPayload(values: VitalFormValues) {
  const payload: Record<string, unknown> = { notes: values.notes.trim() };
  if (values.systolic.trim() !== '' && values.diastolic.trim() !== '') {
    payload.bloodPressure = `${Number(values.systolic)}/${Number(values.diastolic)}`;
  }
  (Object.keys(VITAL_LIMITS) as NumericVitalField[]).forEach((field) => {
    if (values[field].trim() !== '') payload[field] = Number(values[field]);
  });
  return payload;
}

/** What a record's readings look like to the evaluator, for live feedback while typing. */
export function vitalValuesToRecord(values: VitalFormValues) {
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const sys = values.systolic.trim();
  const dia = values.diastolic.trim();
  return {
    bloodPressure: sys !== '' && dia !== '' ? `${sys}/${dia}` : null,
    temperature: num(values.temperature),
    pulse: num(values.pulse),
    spo2: num(values.spo2),
  };
}

export function valuesFromRecord(record: any | null | undefined): VitalFormValues {
  const v = emptyVitalValues();
  if (!record) return v;
  const str = (x: unknown) => (x === null || x === undefined ? '' : String(x));
  const bp = typeof record.bloodPressure === 'string' ? record.bloodPressure.split('/') : [];
  v.systolic = (bp[0] || '').trim();
  v.diastolic = (bp[1] || '').trim();
  (Object.keys(VITAL_LIMITS) as NumericVitalField[]).forEach((f) => { v[f] = str(record[f]); });
  v.notes = str(record.notes);
  return v;
}

/** Body mass index to one decimal place, or null unless both measurements are usable. */
export function calcBmi(weightKg: unknown, heightCm: unknown): number | null {
  const w = toReading(weightKg);
  const h = toReading(heightCm);
  if (w === null || h === null || w <= 0 || h <= 0) return null;
  const m = h / 100;
  return Math.round((w / (m * m)) * 10) / 10;
}
