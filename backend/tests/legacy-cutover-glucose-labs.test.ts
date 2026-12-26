import { describe, expect, it } from 'vitest';
import { chunkValues, planGlucoseLabs } from '../src/migration/hospitalbooks/glucoseLabMapper';

describe('HospitalBooks glucose laboratory mapping', () => {
  const base = {
    signs: [
      { sign_id: 501, date_id: 1, vital_id: 10, value: '6.2' },
      { sign_id: 502, date_id: 1, vital_id: 11, value: '5.1' },
    ],
    dates: [{ date_id: 1, attendance_id: 100, value_date: '2025-02-01T09:00:00Z' }],
    attendanceMap: new Map([['100', 'attendance-1']]),
    attendanceDates: new Map([['attendance-1', new Date('2025-02-01T08:00:00Z')]]),
    templates: new Map([['INVE46D', { id: 'template-rbs' }], ['INVE46F', { id: 'template-fbs' }]]),
    services: new Map([['INVE46D', 'service-rbs'], ['INVE46F', 'service-fbs']]),
    alreadyMapped: new Map<string, string>(), existing: [],
    systemUserId: 'system-user', now: new Date('2026-12-26T12:00:00Z'),
    newId: (() => { let i = 0; return () => `lab-${++i}`; })(),
  };
  it('splits large database lookup lists into bounded batches', () => {
    const values = Array.from({ length: 32_765 }, (_, index) => `attendance-${index}`);
    const batches = chunkValues(values, 500);
    expect(batches).toHaveLength(66);
    expect(Math.max(...batches.map(batch => batch.length))).toBe(500);
    expect(batches.flat()).toEqual(values);
  });
  it('maps RBS and FBS to their own Veridian lab templates and result fields', () => {
    const plan = planGlucoseLabs(base);
    expect(plan.summary).toMatchObject({ legacyGlucoseReadings: 2, create: 2, skipped: 0 });
    expect(plan.items[0].data).toMatchObject({
      attendanceId: 'attendance-1', templateId: 'template-rbs', serviceCatalogId: 'service-rbs',
      status: 'completed', result: { glucose_random: 6.2 }, units: 'mmol/L',
    });
    expect(plan.items[1].data).toMatchObject({
      templateId: 'template-fbs', result: { glucose_fasting: 5.1 }, units: 'mmol/L',
    });
  });
  it('skips exact existing results and already-mapped source sign IDs', () => {
    const plan = planGlucoseLabs({
      ...base, alreadyMapped: new Map([['502', 'existing-lab']]),
      existing: [{ attendanceId: 'attendance-1', templateId: 'template-rbs', completedAt: new Date('2025-02-01T09:00:00Z'), result: { glucose_random: 6.2 } }],
    });
    expect(plan.summary.create).toBe(0);
    expect(plan.items.map(i => i.action)).toEqual(['skipped', 'already_imported']);
  });
  it('does not create results for unimported attendances or invalid values', () => {
    const plan = planGlucoseLabs({ ...base, attendanceMap: new Map(), signs: [{ sign_id: 503, date_id: 1, vital_id: 10, value: 'not numeric' }] });
    expect(plan.summary.create).toBe(0);
    expect(plan.items[0].action).toBe('skipped');
  });
});
