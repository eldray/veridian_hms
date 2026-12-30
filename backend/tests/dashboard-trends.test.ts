import { describe, expect, it } from 'vitest';
import { resolveTrendRange } from '../src/modules/dashboard/trendRange';

const day = (d: Date) => d.toISOString().slice(0, 10);
describe('dashboard trend range', () => {
  const now = new Date('2026-12-30T15:00:00Z');
  it('defaults to the last 14 days ending today', () => {
    const { start, end } = resolveTrendRange(undefined, undefined, now);
    expect(day(end)).toBe('2026-12-30');
    expect(day(start)).toBe('2026-12-17');
  });
  it('swaps a reversed range and ignores malformed dates', () => {
    const r = resolveTrendRange('2026-12-10', '2026-12-01', now);
    expect([day(r.start), day(r.end)]).toEqual(['2026-12-01', '2026-12-10']);
    expect(day(resolveTrendRange('nonsense', 'bad', now).end)).toBe('2026-12-30');
  });
  it('caps the range at 92 days, keeping the end date', () => {
    const r = resolveTrendRange('2020-01-01', '2026-12-30', now);
    expect(day(r.end)).toBe('2026-12-30');
    expect((r.end.getTime() - r.start.getTime()) / 86400000 + 1).toBe(92);
  });
});
