// Vital-sign thresholds shared by the nursing workspace's alert list and the tinted vitals tiles, so the
// two can never disagree.
//
// A reading that was not taken arrives from the API as `null` (the columns are nullable). It must be
// treated as "no reading", never as a number: `null < 35` is true in JavaScript, which used to raise a
// false "Hypothermia: null°C" alert for any patient whose temperature had not been recorded.

export type VitalLevel = 'warning' | 'critical';
export type VitalKey = 'bp' | 'temp' | 'pulse' | 'spo2';
export type VitalFlags = Partial<Record<VitalKey, VitalLevel>>;
export interface VitalAlert { level: VitalLevel; message: string; key: VitalKey }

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

  const add = (key: VitalKey, level: VitalLevel, message: string) => {
    alerts.push({ key, level, message });
    if (!flags[key] || rank[level] > rank[flags[key] as VitalLevel]) flags[key] = level;
  };

  const bp = typeof vitals.bloodPressure === 'string' ? vitals.bloodPressure.trim() : '';
  const systolic = bp ? toReading(bp.split('/')[0]) : null;
  if (systolic !== null) {
    if (systolic >= 180) add('bp', 'critical', `Hypertensive crisis: BP ${bp}`);
    else if (systolic >= 140) add('bp', 'warning', `High BP: ${bp}`);
    else if (systolic < 90) add('bp', 'warning', `Low BP: ${bp}`);
  }

  const temperature = toReading(vitals.temperature);
  if (temperature !== null) {
    if (temperature >= 39.5) add('temp', 'critical', `High fever: ${temperature}°C`);
    else if (temperature >= 38) add('temp', 'warning', `Fever: ${temperature}°C`);
    else if (temperature < 35) add('temp', 'critical', `Hypothermia: ${temperature}°C`);
  }

  const spo2 = toReading(vitals.spo2);
  if (spo2 !== null) {
    if (spo2 < 90) add('spo2', 'critical', `Critical SpO₂: ${spo2}%`);
    else if (spo2 < 94) add('spo2', 'warning', `Low SpO₂: ${spo2}%`);
  }

  const pulse = toReading(vitals.pulse);
  if (pulse !== null) {
    if (pulse > 130) add('pulse', 'critical', `Severe tachycardia: ${pulse} bpm`);
    else if (pulse > 100) add('pulse', 'warning', `Tachycardia: ${pulse} bpm`);
    else if (pulse < 50) add('pulse', 'warning', `Bradycardia: ${pulse} bpm`);
  }

  return { flags, alerts };
}
