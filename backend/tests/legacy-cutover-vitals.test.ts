import { describe, expect, it } from 'vitest';
import { classifyVital, planVitals } from '../src/migration/hospitalbooks/vitalsMapper';

// Invented data only.
const NOW = new Date('2026-12-25T12:00:00Z');
let n = 0;
const newId = () => `id-${++n}`;
const vitalList = [
  { Vital_ID: 1, Name: 'Temperature', Unit: 'C' }, { Vital_ID: 2, Name: 'Systolic BP', Unit: 'mmHg' }, { Vital_ID: 3, Name: 'Diastolic BP', Unit: 'mmHg' },
  { Vital_ID: 4, Name: 'Pulse Rate', Unit: 'bpm' }, { Vital_ID: 5, Name: 'Weight', Unit: 'kg' }, { Vital_ID: 6, Name: 'Blood Pressure', Unit: '' }, { Vital_ID: 7, Name: 'Fundal Height', Unit: 'cm' }, { Vital_ID: 8, Name: 'Respiratory Rate', Unit: '/min' },
];
const dates = [
  { date_id: 1, attendance_id: 100, value_date: '2025-02-01T09:00:00Z', created_on: '2025-02-01T09:01:00Z' },
  { date_id: 2, attendance_id: 100, value_date: '2012-02-01T09:00:00Z' },
  { date_id: 3, attendance_id: 999, value_date: '2025-02-01T09:00:00Z' },
  { date_id: 4, attendance_id: 100, value_date: '2025-02-02T09:00:00Z' },
  { date_id: 5, attendance_id: 100, value_date: '2025-02-03T09:00:00Z' },
];
const signs = [
  { sign_id: 1, date_id: 1, vital_id: 1, value: '37.2' }, { sign_id: 2, date_id: 1, vital_id: 2, value: '120' }, { sign_id: 3, date_id: 1, vital_id: 3, value: '80' },
  { sign_id: 4, date_id: 1, vital_id: 4, value: '78' }, { sign_id: 5, date_id: 1, vital_id: 7, value: '28' },
  { sign_id: 6, date_id: 2, vital_id: 6, value: '110 / 70' }, { sign_id: 7, date_id: 2, vital_id: 5, value: '65.5' },
  { sign_id: 8, date_id: 3, vital_id: 1, value: '36' },
  { sign_id: 9, date_id: 4, vital_id: 1, value: '370' }, { sign_id: 10, date_id: 4, vital_id: 4, value: 'fast' }, { sign_id: 12, date_id: 4, vital_id: 8, value: '16.5' },
  { sign_id: 11, date_id: 5, vital_id: 1, value: '' },
];
const base = {
  vitalList, dates, signs, attendanceMap: new Map([['100', 'att-100']]), attendancePatient: new Map([['att-100', 'pat-1']]),
  attendanceDates: new Map([['att-100', new Date('2025-02-01T08:00:00Z')]]), alreadyMapped: new Map<string, string>(), systemUserId: 'sys', now: NOW, newId,
};

describe('legacy vitals', () => {
  it('classifies vital names', () => {
    expect(classifyVital('Temperature')).toBe('temperature');
    expect(classifyVital('Systolic BP')).toBe('systolic');
    expect(classifyVital('Heart rate')).toBe('pulse');
    expect(classifyVital('Resp. Rate')).toBe('respiration');
    expect(classifyVital('SPO2')).toBe('spo2');
    expect(classifyVital('Fundal Height')).toBe('other');
  });
  it('builds one reading per date: fields, combined blood pressure and extra values in notes', () => {
    const plan = planVitals(base);
    const first = plan.items.find(i => i.sourceKey === '1')!.data!;
    expect(first).toMatchObject({ attendanceId: 'att-100', patientId: 'pat-1', temperature: 37.2, pulse: 78, height: null, bloodPressure: '120/80', recordedAt: new Date('2025-02-01T09:00:00Z') });
    expect(first.notes).toContain('Fundal Height: 28 cm');
    expect(plan.items.find(i => i.sourceKey === '2')!.data).toMatchObject({ bloodPressure: '110/70', weight: 65.5 });
  });
  it('repairs bad dates, skips unknown visits and empty readings, keeps odd values and flags them', () => {
    const plan = planVitals(base);
    const bad = plan.items.find(i => i.sourceKey === '2')!;
    expect(bad.issues).toContain('implausible_reading_date');
    expect(bad.data!.recordedAt).toEqual(new Date('2025-02-01T08:00:00Z'));
    expect(plan.items.find(i => i.sourceKey === '3')).toMatchObject({ action: 'skipped', issues: ['attendance_not_imported'] });
    const odd = plan.items.find(i => i.sourceKey === '4')!;
    expect(odd.data!.temperature).toBe(370);
    expect(odd.issues).toEqual(expect.arrayContaining(['implausible_temperature', 'non_numeric_value']));
    expect(odd.data!.notes).toContain('Pulse Rate: fast');
    expect(odd.data!.respiration).toBeNull();
    expect(odd.data!.notes).toContain('Respiratory Rate: 16.5 /min');
    expect(odd.issues).toContain('fractional_respiration');
    expect(plan.items.find(i => i.sourceKey === '5')!.action).toBe('skipped');
  });
  it('is idempotent', () => {
    expect(planVitals({ ...base, alreadyMapped: new Map(dates.map(d => [String(d.date_id), 'x'])) }).summary.create).toBe(0);
  });
});
