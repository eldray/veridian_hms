// Helpers shared by the New Referral page: turn a patient / visit record into the identity
// keys of the referral form. Only keys the form really has are written (see onlyKnownKeys).
import { formatDate } from '../../utils/dateFormat';

/** Only write a value when the form has that key, and never write blanks over typed text. */
export const onlyKnownKeys = <T extends Record<string, unknown>>(prev: T, values: Record<string, unknown>): Partial<T> => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    if (k in prev && v !== undefined && v !== null && v !== '') out[k] = v;
  }
  return out as Partial<T>;
};

export const ageFromDob = (dob: unknown): string => {
  if (!dob) return '';
  const d = new Date(dob as string);
  if (!Number.isFinite(d.getTime())) return '';
  const now = new Date();
  let years = now.getFullYear() - d.getFullYear();
  if (now.getMonth() < d.getMonth() || (now.getMonth() === d.getMonth() && now.getDate() < d.getDate())) years -= 1;
  return years >= 0 && years <= 125 ? `${years} years` : '';
};

export const fmtDate = (v: unknown): string => {
  if (!v) return '';
  const d = new Date(v as string);
  return Number.isFinite(d.getTime()) ? formatDate(d) : String(v);
};

/** "36" → "36 years"; strings that already say what they are ("5 months") are kept. */
export const ageLabel = (age: unknown): string => {
  if (age === '' || age == null) return '';
  const text = String(age).trim();
  return /^\d+(\.\d+)?$/.test(text) ? `${text} years` : text;
};

export const titleCaseSex = (value: unknown): string => {
  const text = String(value ?? '').trim().toLowerCase();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
};

export const roleLabel = (role: unknown): string => {
  const text = role ? String(role).replace(/_/g, ' ') : '';
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
};
