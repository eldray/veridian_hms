export const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAYS = 92;
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Resolve the requested range: defaults to the last 14 days, at most 92 days, never in reverse. */
export function resolveTrendRange(startDate?: string, endDate?: string, now = new Date()): { start: Date; end: Date } {
  const parse = (value?: string) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : null);
  const today = new Date(`${ymd(now)}T00:00:00.000Z`);
  let end = parse(endDate) ?? today;
  let start = parse(startDate) ?? new Date(end.getTime() - 13 * DAY_MS);
  if (start > end) [start, end] = [end, start];
  if ((end.getTime() - start.getTime()) / DAY_MS + 1 > MAX_DAYS) start = new Date(end.getTime() - (MAX_DAYS - 1) * DAY_MS);
  return { start, end };
}

