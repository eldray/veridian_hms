/** Helpers for reading rows of the HospitalBooks archive (JSON payloads copied from SQL Server). */
export type LegacyRow = Record<string, unknown>;

/** Extract exact Medisys usernames from App_Menu_Users, preferring its SysUser_Name column. */
export function extractLegacyUsernames(rows: LegacyRow[]): string[] {
  return [...new Set(rows
    .map(row => text(field(row, 'SysUser_Name', 'Sys_User_Name', 'UserName', 'Username', 'Name')))
    .filter((username): username is string => Boolean(username)))].sort((a, b) => a.localeCompare(b));
}

const fieldKey = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Case-insensitive column lookup; returns the first non-null match. */
export function field(row: LegacyRow, ...names: string[]): unknown {
  const keys = new Map(Object.keys(row).map(key => [fieldKey(key), key]));
  for (const name of names) {
    const key = keys.get(fieldKey(name));
    if (key !== undefined && row[key] !== null && row[key] !== undefined) return row[key];
  }
  return null;
}

export function isBinaryValue(value: unknown): boolean {
  return typeof value === 'object' && value !== null && ('$binaryHex' in value || '$binaryBase64' in value);
}

export function text(value: unknown): string | null {
  if (value === null || value === undefined || isBinaryValue(value)) return null;
  const result = String(value).trim();
  return result.length ? result : null;
}

export function num(value: unknown): number | null {
  const t = text(value);
  if (t === null) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function dateOf(value: unknown): Date | null {
  const t = text(value);
  if (t === null) return null;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** A date that is real but cannot be a modern business date (typing or clock errors in the legacy data). */
export function isImplausibleDate(date: Date, now: Date, earliest = new Date('1900-01-01T00:00:00Z')): boolean {
  return date.getTime() < earliest.getTime() || date.getTime() > now.getTime() + 24 * 3600 * 1000;
}

/** Copy of a row that is safe to store as JSON text: binary columns (photos, signatures) are replaced by a marker. */
export function withoutBinary(row: LegacyRow): LegacyRow {
  const copy: LegacyRow = {};
  for (const [key, value] of Object.entries(row)) copy[key] = isBinaryValue(value) ? '[binary kept in archive only]' : value;
  return copy;
}

/** id -> description lookup built from a small legacy lookup table. */
export function buildLookup(rows: LegacyRow[], idNames: string[], descriptionNames: string[]): Map<string, string> {
  const lookup = new Map<string, string>();
  for (const row of rows) {
    const id = text(field(row, ...idNames));
    const description = text(field(row, ...descriptionNames));
    if (id !== null && description !== null) lookup.set(id, description);
  }
  return lookup;
}
