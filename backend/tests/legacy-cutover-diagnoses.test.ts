import { describe, expect, it } from 'vitest';
import { normalizeCode, planDiagnoses } from '../src/migration/hospitalbooks/diagnosisMapper';

// Invented data only.
const NOW = new Date('2026-12-25T12:00:00Z');
let n = 0;
const newId = () => `id-${++n}`;
const list = [
  { Diagnosis_ID: 1, Code: 'b50.9', Name: 'Malaria', Active: true },
  { Diagnosis_ID: 2, Code: ' I10 ', Name: 'Hypertension', Active: true },
  { Diagnosis_ID: 3, Code: '', Name: 'Unlisted thing', Active: true },
  { Diagnosis_ID: 4, Code: 'B50.9', Name: 'Malaria duplicate code', Active: true },
  { Diagnosis_ID: 5, Code: 'Z00', Name: 'Never used', Active: true },
];
const rows = [
  { ID: 10, Attendance_ID: 100, Diagnosis_ID: 1, Diagnosis_Dt: '2025-02-01T00:00:00Z', Create_Dt: '2025-02-01T09:00:00Z' },
  { ID: 11, Attendance_ID: 100, Diagnosis_ID: 2, Diagnosis_Dt: '2025-02-01T00:00:00Z', Create_Dt: '2025-02-01T09:05:00Z' },
  { ID: 12, Attendance_ID: 101, Diagnosis_ID: 3, Diagnosis_Dt: '2011-02-01T00:00:00Z', Create_Dt: '2025-03-01T09:00:00Z' },
  { ID: 13, Attendance_ID: 101, Diagnosis_ID: 4, Diagnosis_Dt: '2025-03-01T00:00:00Z', Create_Dt: '2025-03-01T09:00:00Z' },
  { ID: 14, Attendance_ID: 999, Diagnosis_ID: 1, Diagnosis_Dt: '2025-03-01T00:00:00Z', Create_Dt: '2025-03-01T09:00:00Z' },
  { ID: 15, Attendance_ID: 100, Diagnosis_ID: 77, Diagnosis_Dt: '2025-03-01T00:00:00Z', Create_Dt: '2025-03-01T09:00:00Z' },
];
const base = {
  diagnosisList: list, attendanceDiagnoses: rows, primaryByAttendance: new Map([['100', '2']]),
  existingDiagnoses: [{ id: 'dx-existing-i10', icdCode: 'I10' }], alreadyMappedCatalog: new Map<string, string>(), alreadyMappedRows: new Map<string, string>(),
  attendanceMap: new Map([['100', 'att-100'], ['101', 'att-101']]), attendanceDates: new Map([['att-100', new Date('2025-02-01T08:00:00Z')], ['att-101', new Date('2025-03-01T08:00:00Z')]]),
  systemUserId: 'sys', now: NOW, newId,
};

describe('legacy diagnosis planning', () => {
  it('normalizes codes', () => expect(normalizeCode(' b50 .9 ')).toBe('B50.9'));
  it('matches existing codes, creates the rest as uncurated, shares duplicates, and skips unused legacy diagnoses', () => {
    const plan = planDiagnoses(base);
    expect(plan.summary).toMatchObject({ catalogUsed: 4, catalogCreate: 2, catalogMatched: 2 });
    expect(plan.catalog.find(c => c.sourceKey === '2')).toMatchObject({ action: 'matched_existing', targetId: 'dx-existing-i10' });
    const malaria = plan.catalog.find(c => c.sourceKey === '1')!;
    expect(malaria.data).toMatchObject({ icdCode: 'B50.9', isCurated: false, morbidityGroup: 'all_other_diseases' });
    expect(plan.catalog.find(c => c.sourceKey === '4')).toMatchObject({ action: 'matched_existing', targetId: malaria.targetId });
    expect(plan.catalog.find(c => c.sourceKey === '3')!.issues).toContain('diagnosis_without_code');
    expect(plan.catalog.find(c => c.sourceKey === '5')).toBeUndefined();
  });
  it('marks the visit main diagnosis primary, otherwise the first one, and the rest additional', () => {
    const plan = planDiagnoses(base);
    const type = (k: string) => plan.rows.find(r => r.sourceKey === k)!.data!.diagnosisType;
    expect(type('11')).toBe('primary');
    expect(type('10')).toBe('additional');
    expect(type('12')).toBe('primary');
    expect(type('13')).toBe('additional');
  });
  it('repairs implausible dates, skips unknown visits or diagnoses, and is idempotent', () => {
    const plan = planDiagnoses(base);
    const bad = plan.rows.find(r => r.sourceKey === '12')!;
    expect(bad.issues).toContain('implausible_diagnosis_date');
    expect(bad.data!.date).toEqual(new Date('2025-03-01T08:00:00Z'));
    expect(plan.rows.find(r => r.sourceKey === '14')!.issues).toEqual(['attendance_not_imported']);
    expect(plan.rows.find(r => r.sourceKey === '15')!.issues).toEqual(['diagnosis_not_in_list']);
    expect(plan.summary).toMatchObject({ create: 4, skipped: 2 });
    const again = planDiagnoses({ ...base, alreadyMappedRows: new Map(rows.map(r => [String(r.ID), 'x'])) });
    expect(again.summary.create).toBe(0);
  });
});
