const MEASUREMENT_FIELDS = ['bloodPressure', 'temperature', 'pulse', 'respiration', 'spo2', 'weight', 'height', 'bmi', 'muac'] as const;
/** Readings taken within this window of the newest record are treated as part of the same set. */
const SAME_SET_WINDOW_MS = 24 * 60 * 60 * 1000;

type VitalsLike = { recordedAt?: string | Date | null; createdAt?: string | Date | null; notes?: string | null };

const timestampOf = (record: VitalsLike): number => {
  const recorded = record.recordedAt ? new Date(record.recordedAt).getTime() : Number.NaN;
  if (Number.isFinite(recorded)) return recorded;
  const created = record.createdAt ? new Date(record.createdAt).getTime() : Number.NaN;
  return Number.isFinite(created) ? created : Number.NEGATIVE_INFINITY;
};

const isBlank = (value: unknown) => value === null || value === undefined || value === '';

/** Return the newest observation regardless of the API's array ordering. */
export function getNewestVitalsRecord<T extends VitalsLike>(records: T[] | null | undefined): T | null {
  if (!Array.isArray(records) || records.length === 0) return null;
  return records.reduce((latest, current) => (timestampOf(current) > timestampOf(latest) ? current : latest));
}

/**
 * The vitals strip's record for one visit: the newest observation, with any reading it lacks filled in from the
 * most recent earlier observation (within 24 hours) that has it. Some staff, and the imported HospitalBooks history,
 * record weight, blood pressure and temperature as separate entries rather than one set, so showing only the single
 * newest entry would hide most of the readings.
 */
export function getLatestVitalsRecord<T extends VitalsLike>(records: T[] | null | undefined): T | null {
  const newest = getNewestVitalsRecord(records);
  if (!newest || !records) return newest;
  const newestAt = timestampOf(newest);
  const earlier = records
    .filter(record => record !== newest && Number.isFinite(timestampOf(record)) && newestAt - timestampOf(record) <= SAME_SET_WINDOW_MS)
    .sort((a, b) => timestampOf(b) - timestampOf(a));
  if (!earlier.length) return newest;
  const merged: Record<string, unknown> = { ...newest };
  for (const field of MEASUREMENT_FIELDS) {
    if (!isBlank(merged[field])) continue;
    const source = earlier.find(record => !isBlank((record as Record<string, unknown>)[field]));
    if (source) merged[field] = (source as Record<string, unknown>)[field];
  }
  if (isBlank(merged.notes)) {
    const source = earlier.find(record => !isBlank(record.notes));
    if (source) merged.notes = source.notes;
  }
  return merged as T;
}
