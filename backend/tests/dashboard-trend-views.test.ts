import { describe, expect, it } from 'vitest';
import { trendViewsForRole } from '../src/modules/dashboard/trendViews';

describe('dashboard trend views by role', () => {
  it('only finance roles can see collections', () => {
    for (const role of ['admin', 'super_admin', 'accounts']) expect(trendViewsForRole(role)).toContain('collections');
    for (const role of ['doctor', 'nurse', 'midwife', 'lab_tech', 'sonographer', 'pharmacist', 'records', 'hr_officer']) expect(trendViewsForRole(role)).not.toContain('collections');
  });
  it('each clinical role sees only its own activity', () => {
    expect(trendViewsForRole('lab_tech')).toEqual(['lab']);
    expect(trendViewsForRole('sonographer')).toEqual(['scans']);
    expect(trendViewsForRole('pharmacist')).toEqual(['dispensing']);
    expect(trendViewsForRole('doctor')).toEqual(['visits', 'lab', 'scans']);
  });
  it('unknown or HR roles get nothing, and role matching is case-insensitive', () => {
    expect(trendViewsForRole('hr_officer')).toEqual([]);
    expect(trendViewsForRole(undefined)).toEqual([]);
    expect(trendViewsForRole('ADMIN')).toContain('visits');
  });
});
