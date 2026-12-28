import { describe, expect, it } from 'vitest';
import { CONFIRMED_FIELD_MATCHES, LabTarget, planLabServices } from '../src/migration/hospitalbooks/labServiceMapper';

const lft: LabTarget = {
  templateId: 'tpl-lft', serviceCatalogId: 'svc-lft', investigationCode: 'INVE74D', description: 'LIVER FUNCTION TEST (LFT)',
  fields: [{ fieldName: 'alt', fieldType: 'number' }, { fieldName: 'albumin', fieldType: 'number' }, { fieldName: 'liver_comment', fieldType: 'textarea' }],
};
const hbv: LabTarget = {
  templateId: 'tpl-hbv', serviceCatalogId: 'svc-hbv', investigationCode: 'INVE64D', description: 'HBV PROFILE',
  fields: [{ fieldName: 'hbsag', fieldType: 'select', options: ['Negative', 'Positive'] }],
};
const base = () => ({
  lines: [
    { Attendance_Service_ID: 1, Attendance_ID: 10, Service_Dt: '2025-03-01T00:00:00Z', Service_ID: 615, Create_By: 'Lab.User' },
    { Attendance_Service_ID: 2, Attendance_ID: 10, Service_Dt: '2025-03-01T00:00:00Z', Service_ID: 615 },
    { Attendance_Service_ID: 3, Attendance_ID: 10, Service_Dt: '2025-03-01T00:00:00Z', Service_ID: 733 },
    { Attendance_Service_ID: 4, Attendance_ID: 10, Service_Dt: '2025-03-01T00:00:00Z', Service_ID: 999 },
    { Attendance_Service_ID: 5, Attendance_ID: 99, Service_Dt: '2025-03-01T00:00:00Z', Service_ID: 615 },
  ],
  results: [
    { result_id: 1, attendance_service_id: 1, template_id: 373, result: '22.6', result_dt: '2025-03-01T10:00:00Z' },
    { result_id: 2, attendance_service_id: 1, template_id: 368, result: '48,8', result_dt: '2025-03-01T10:05:00Z' },
    { result_id: 3, attendance_service_id: 1, template_id: 999, result: 'hemolysed', result_dt: '2025-03-01T10:06:00Z' },
    { result_id: 4, attendance_service_id: 3, template_id: 164, result: 'NON-REACTIVE', result_dt: '2025-03-01T11:00:00Z' },
  ],
  resultTemplates: [
    { template_id: 373, service_id: 615, description: 'ALT/GPT', normal: '<= 50', units: 'u/l' },
    { template_id: 368, service_id: 615, description: 'Albumin', normal: '35 -52', units: 'g/L' },
    { template_id: 999, service_id: 615, description: 'Sample note', normal: null, units: '' },
    { template_id: 164, service_id: 733, description: 'Hepatitis B Surface Antigen (HBsAg)', normal: null, units: null },
  ],
  attendanceMap: new Map([['10', 'att-10']]), attendanceDates: new Map([['att-10', new Date('2025-03-01T08:00:00Z')]]),
  targets: new Map([['615', lft], ['733', hbv]]), alreadyMapped: new Map<string, string>(),
  existingGlucose: new Set<string>(), glucoseTemplateIds: new Set<string>(),
  systemUserId: 'system', legacyUsers: new Map([['lab.user', 'user-lab']]), now: new Date('2026-12-28T12:00:00Z'),
  newId: (() => { let i = 0; return () => `lab-${++i}`; })(),
});

describe('HospitalBooks lab service phase', () => {
  it('fills only confirmed numeric fields and keeps every original value as legacy text', () => {
    const plan = planLabServices(base());
    const first = plan.items.find(i => i.sourceKey === '1')!.data;
    expect(first).toMatchObject({ status: 'completed', templateId: 'tpl-lft', serviceCatalogId: 'svc-lft', createdById: 'user-lab' });
    expect(first.result).toMatchObject({ alt: 22.6, albumin: 48.8 });
    expect(first.result.legacy_values).toHaveLength(3);
    expect(first.result.legacy_values[1]).toMatchObject({ component: 'Albumin', value: '48,8', units: 'g/L' });
    expect(first.result.legacy_values[2]).toMatchObject({ component: 'Sample note', value: 'hemolysed' });
    expect(first.completedAt).toEqual(new Date('2025-03-01T10:06:00Z'));
  });
  it('never converts reactive wording into Positive/Negative', () => {
    const plan = planLabServices(base());
    const hb = plan.items.find(i => i.sourceKey === '3')!.data;
    expect(hb.result.hbsag).toBeUndefined();
    expect(hb.result.legacy_values[0].value).toBe('NON-REACTIVE');
    expect(plan.summary.selectValuesKeptAsLegacyText).toBe(1);
  });
  it('accepts a select value only when it already equals an option', () => {
    const input = base(); input.results[3].result = 'negative';
    const hb = planLabServices(input).items.find(i => i.sourceKey === '3')!.data;
    expect(hb.result.hbsag).toBe('Negative');
  });
  it('keeps lines without results as cancelled, skips non-lab and unimported visits, and is idempotent', () => {
    const plan = planLabServices(base());
    expect(plan.items.find(i => i.sourceKey === '2')!.data).toMatchObject({ status: 'cancelled', result: null, completedAt: null });
    expect(plan.summary.notLabServiceLines).toBe(1);
    expect(plan.items.find(i => i.sourceKey === '5')).toMatchObject({ action: 'skipped', issues: ['attendance_not_imported'] });
    const again = planLabServices({ ...base(), alreadyMapped: new Map([['1', 'x'], ['2', 'y'], ['3', 'z']]) });
    expect(again.summary).toMatchObject({ create: 0, alreadyImported: 3 });
  });
  it('does not duplicate glucose results already imported from vitals', () => {
    const input = base(); input.glucoseTemplateIds = new Set(['tpl-lft']); input.existingGlucose = new Set(['att-10|tpl-lft']);
    expect(planLabServices(input).summary.issueCounts.glucose_already_imported_from_vitals).toBe(3 - 1);
  });
  it('only confirmed services have field matches', () => {
    expect(Object.keys(CONFIRMED_FIELD_MATCHES).sort()).toEqual(['605', '613', '615', '644', '650', '733']);
  });
});
