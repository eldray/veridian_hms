/**
 * Shared display convention for medication directions.
 * Examples: 1g X TDS X 5 DAYS; 500ml X BD X 24 HRS.
 */
const FREQUENCY_ALIASES: Record<string, string> = {
  once: 'STAT', onetime: 'STAT', singledose: 'STAT',
  '0hrs': '0 HRS', '0hr': '0 HRS', '0h': '0 HRS',
  '12hrs': '12 HRS', '12hr': '12 HRS', '12h': '12 HRS',
  '24hrs': '24 HRS', '24hr': '24 HRS', '24h': '24 HRS',
  od: 'OD', daily: 'OD', oncedaily: 'OD', onceaday: 'OD', every24hours: 'OD',
  bd: 'BD', bid: 'BD', twicedaily: 'BD', twiceaday: 'BD', every12hours: 'BD',
  tds: 'TDS', tid: 'TDS', threetimesdaily: 'TDS', every8hours: 'TDS',
  qid: 'QID', qds: 'QID', fourtimesdaily: 'QID', every6hours: 'QID',
  stat: 'STAT', st: 'STAT', prn: 'PRN', sos: 'SOS', qod: 'QOD', alternatedays: 'QOD', everyotherday: 'QOD',
  nocte: 'NOCTE', mane: 'MANE',
};

export function normalizePrescriptionFrequency(value?: string | null): string {
  const frequency = String(value ?? '').trim();
  if (!frequency) return '';
  const key = frequency.toLowerCase().replace(/\s+/g, '');
  return FREQUENCY_ALIASES[key] ?? frequency.toUpperCase();
}

export function normalizePrescriptionDuration(value?: string | null): string {
  const duration = String(value ?? '').trim();
  if (!duration) return '';
  const match = duration.match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
  if (!match) return duration.toUpperCase();
  const [, amount, rawUnit] = match;
  const unit = rawUnit.trim().toLowerCase();
  if (!unit || ['d', 'day', 'days', 'dy', 'dys'].includes(unit)) return `${amount} DAYS`;
  if (['h', 'hr', 'hrs', 'hour', 'hours'].includes(unit)) return `${amount} HRS`;
  if (['wk', 'wks', 'week', 'weeks'].includes(unit)) return `${amount} WEEKS`;
  if (['mo', 'mos', 'month', 'months'].includes(unit)) return `${amount} MONTHS`;
  return `${amount} ${rawUnit.trim().toUpperCase()}`;
}

export function formatPrescriptionDisplay(
  dosage?: string | null,
  frequency?: string | null,
  duration?: string | null,
): string {
  return [String(dosage ?? '').trim(), normalizePrescriptionFrequency(frequency), normalizePrescriptionDuration(duration)]
    .filter(Boolean)
    .join(' X ');
}

/** Avoid repeating a strength already included in the stock item name. */
export function formatMedicationDisplayName(name?: string | null, strength?: string | null): string {
  const base = String(name ?? '').trim();
  const extra = String(strength ?? '').trim();
  if (!extra || base.toLowerCase().replace(/\\s+/g, '').includes(extra.toLowerCase().replace(/\\s+/g, ''))) return base;
  return [base, extra].filter(Boolean).join(' ');
}
