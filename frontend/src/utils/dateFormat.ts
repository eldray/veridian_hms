/**
 * Hospital-wide date presentation helpers.
 *
 * Display dates as DD/MM/YYYY (Ghana day-first convention). Keep API/database
 * values ISO-8601; these helpers are for presentation only.
 */
const pad2 = (value: number): string => String(value).padStart(2, '0');

export function parseDisplayDate(value: unknown): Date | null {
  if (value == null || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;

  const raw = String(value).trim();
  if (!raw) return null;

  // Date-only ISO values must be parsed as local calendar dates, not UTC
  // midnight (which can display as the previous day in some time zones).
  const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const parsed = new Date(year, month - 1, day);
    return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day
      ? parsed
      : null;
  }

  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const ghanaParts = (date: Date) => Object.fromEntries(
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Accra',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date).map(part => [part.type, part.value]),
) as Record<string, string>;

/** Date-only values retain their calendar date; timestamps are rendered in Ghana local time. */
export function formatDate(value: unknown, fallback = '—'): string {
  if (typeof value === 'string') {
    const dateOnly = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnly) return `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;
  }
  const date = parseDisplayDate(value);
  if (!date) return fallback;
  const parts = ghanaParts(date);
  return `${parts.day}/${parts.month}/${parts.year}`;
}

export function formatDateTime(value: unknown, fallback = '—'): string {
  const date = parseDisplayDate(value);
  if (!date) return fallback;
  const parts = ghanaParts(date);
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

export function formatDateWithMonthName(value: unknown, fallback = '—'): string {
  const date = parseDisplayDate(value);
  if (!date) return fallback;
  return `${pad2(date.getDate())}/${date.toLocaleDateString('en-GB', { month: 'short' })}/${date.getFullYear()}`;
}
