import { describe, expect, it } from 'vitest';
import { classifyVital, planVitals } from '../src/migration/hospitalbooks/vitalsMapper';

// Invented data only.
const NOW = new Date('2026-12-25T12:00:00Z');
let n = 0;
const newId = () => `id-${++n}`;
const vitalList = [
  { Vital_ID: 2, Name: 'Blood Pressure', Unit: 'Millimeters of mercury' },
  { Vital_ID: 8, Name: 'Diastolic Pressure', Unit: 'Millimeters of Mercury' },
  { Vital_ID: 6, Name: 'Height', Unit: 'Centimeters' },
  { Vital_ID: 4, Name: 'Pulse Rate', Unit: 'Beats Per Minute' },
  { Vital_ID: 5, Name: 'Respiration', Unit: 'Breaths per minute' },
  { Vital_ID: 7, Name: 'Systolic Pressure', Unit: 'Millimeters of Mercury' },
  { Vital_ID: 3, Name: 'Temperature', Unit: 'Degree Celcius' },
  { Vital_ID: 1, Name: 'Weight', Unit: 'Kilograms' },
  { Vital_ID: 9, Name: 'SPO2', Unit: 'Percentage' },
  { Vital_ID: 10, Name: 'RBS', Unit: 'mmol/L' },
  { Vital_ID: 11, Name: 'FBS', Unit: 'mmol/L' },
  { Vital_ID: 99, Name: 'Unreviewed source label', Unit: 'cm' },
];
const dates = [
  { date_id: 1, attendance_id: 100, value_date: '2025-02-01T09:00:00Z', created_on: '2025-02-01T09:01:00Z' },
  { date_id: 2, attendance_id: 100, value_date: '2012-02-01T09:00:00Z' },
  { date_id: 3, attendance_id: 999, value_date: '2025-02-01T09:00:00Z' },
  { date_id: 4, attendance_id: 100, value_date: '2025-02-02T09:00:00Z' },
  { date_id: 5, attendance_id: 100, value_date: '2025-02-03T09:00:00Z' },
];
const signs = [
  { sign_id: 1, date_id: 1, vital_id: 3, value: '37.2' }, { sign_id: 2, date_id: 1, vital_id: 7, value: '120' }, { sign_id: 3, date_id: 1, vital_id: 8, value: '80' },
  { sign_id: 4, date_id: 1, vital_id: 4, value: '78' }, { sign_id: 5, date_id: 1, vital_id: 99, value: '28' }, { sign_id: 14, date_id: 1, vital_id: 100, value: '29' },
  { sign_id: 6, date_id: 2, vital_id: 2, value: '110 / 70' }, { sign_id: 7, date_id: 2, vital_id: 1, value: '65.5' },
  { sign_id: 8, date_id: 3, vital_id: 3, value: '36' },
  { sign_id: 9, date_id: 4, vital_id: 3, value: '370' }, { sign_id: 10, date_id: 4, vital_id: 4, value: 'fast' }, { sign_id: 12, date_id: 4, vital_id: 5, value: '16.5' },
  { sign_id: 13, date_id: 4, vital_id: 10, value: '5.8' },
  { sign_id: 11, date_id: 5, vital_id: 3, value: '' },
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
    expect(first.notes).toContain('Unreviewed source label: 28 cm');
    expect(first.notes).toContain('Vital 100: 29');
    expect(plan.decodeTable['ID 3: Temperature (Degree Celcius) -> temperature']).toBe(3);
    expect(plan.decodeTable['ID 10: RBS (mmol/L) -> other']).toBe(1);
    expect(plan.decodeTable['ID 11: FBS (mmol/L) -> other']).toBe(0);
    expect(plan.summary.issueCounts.unknown_vital).toBe(1);
    expect(plan.summary.lookupRows).toBe(12);
    expect(plan.decodeTable['ID 99: Unreviewed source label (cm) -> other']).toBe(1);
    expect(plan.decodeTable['ID 100: not found in Vital_Signs lookup -> review']).toBe(1);
    expect(plan.summary.unapprovedLookupIds).toEqual(['99']);
    expect(plan.decodeTable['ID 1: Weight (Kilograms) -> weight']).toBe(1);
    expect(plan.decodeTable['ID 2: Blood Pressure (Millimeters of mercury) -> bp']).toBe(1);
    expect(plan.decodeTable['ID 4: Pulse Rate (Beats Per Minute) -> pulse']).toBe(2);
    expect(plan.decodeTable['ID 5: Respiration (Breaths per minute) -> respiration']).toBe(1);
    expect(plan.decodeTable['ID 6: Height (Centimeters) -> height']).toBe(0);
    expect(plan.decodeTable['ID 7: Systolic Pressure (Millimeters of Mercury) -> systolic']).toBe(1);
    expect(plan.decodeTable['ID 8: Diastolic Pressure (Millimeters of Mercury) -> diastolic']).toBe(1);
    expect(plan.decodeTable['ID 9: SPO2 (Percentage) -> spo2']).toBe(0);
    expect(plan.items.find(i => i.sourceKey === '4')!.data!.notes).not.toContain('RBS');
    expect(plan.items.find(i => i.sourceKey === '4')!.data!.notes).not.toContain('FBS');
    expect(plan.items.find(i => i.sourceKey === '2')!.data).toMatchObject({ bloodPressure: '110/70', weight: 65.5 });
  });
  it('repairs bad dates, skips unknown visits and empty readings, keeps odd values and flags them', () => {
    const plan = planVitals(base);
    const bad = plan.items.find(i => i.sourceKey === '2')!;
    expect(bad.issues).toContain('implausible_reading_date');
    expect(bad.data!.recordedAt).toEqual(new Date('2025-02-01T08:00:00Z'));
    expect(plan.items.find(i => i.sourceKey === '3')).toMatchObject({ action: 'skipped', issues: ['attendance_not_imported'] });
    const odd = plan.items.find(i => i.sourceKey === '4')!;
    expect(odd.data!.temperature).toBeNull();
    expect(odd.data!.notes).toContain('Temperature: 370 Degree Celcius');
    expect(odd.issues).toEqual(expect.arrayContaining(['implausible_temperature', 'non_numeric_value']));
    expect(odd.data!.notes).toContain('Pulse Rate: fast');
    expect(odd.data!.respiration).toBeNull();
    expect(odd.data!.notes).toContain('Respiration: 16.5 Breaths per minute');
    expect(odd.issues).toContain('fractional_respiration');
    expect(plan.items.find(i => i.sourceKey === '5')!.action).toBe('skipped');
  });
  it('retains source units for incomplete systolic and diastolic blood-pressure readings', () => {
    const plan = planVitals({
      ...base,
      dates: [dates[0], { ...dates[0], date_id: 6 }],
      signs: [
        { sign_id: 301, date_id: 1, vital_id: 7, value: '112' },
        { sign_id: 302, date_id: 6, vital_id: 8, value: '62' },
      ],
    });
    const systolicOnly = plan.items.find(i => i.sourceKey === '1')!;
    const diastolicOnly = plan.items.find(i => i.sourceKey === '6')!;
    expect(systolicOnly.issues).toContain('incomplete_blood_pressure');
    expect(systolicOnly.data!.bloodPressure).toBeNull();
    expect(systolicOnly.data!.notes).toContain('Blood pressure part: 112 Millimeters of Mercury / ?');
    expect(diastolicOnly.issues).toContain('incomplete_blood_pressure');
    expect(diastolicOnly.data!.bloodPressure).toBeNull();
    expect(diastolicOnly.data!.notes).toContain('Blood pressure part: ? / 62 Millimeters of Mercury');
  });
  it('keeps implausible numeric values in historical notes instead of structured clinical fields', () => {
    const outOfRangeSigns = [
      { sign_id: 201, date_id: 1, vital_id: 3, value: '360' },
      { sign_id: 202, date_id: 1, vital_id: 4, value: '0' },
      { sign_id: 203, date_id: 1, vital_id: 5, value: '0' },
      { sign_id: 204, date_id: 1, vital_id: 1, value: '0' },
      { sign_id: 205, date_id: 1, vital_id: 6, value: '0' },
      { sign_id: 206, date_id: 1, vital_id: 9, value: '0' },
    ];
    const reading = planVitals({ ...base, signs: outOfRangeSigns }).items.find(i => i.sourceKey === '1')!;
    expect(reading.action).toBe('create');
    expect(reading.data).toMatchObject({
      temperature: null, pulse: null, respiration: null, weight: null, height: null, spo2: null,
    });
    expect(reading.issues).toEqual(expect.arrayContaining([
      'implausible_temperature', 'implausible_pulse', 'implausible_respiration',
      'implausible_weight', 'implausible_height', 'implausible_spo2',
    ]));
    for (const original of ['360', '0']) expect(reading.data!.notes).toContain(original);
  });
  it('is idempotent', () => {
    expect(planVitals({ ...base, alreadyMapped: new Map(dates.map(d => [String(d.date_id), 'x'])) }).summary.create).toBe(0);
  });
});
