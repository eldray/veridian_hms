/** Return the newest observation regardless of the API's array ordering. */
export function getLatestVitalsRecord<T extends {
  recordedAt?: string | Date | null;
  createdAt?: string | Date | null;
}>(records: T[] | null | undefined): T | null {
  if (!Array.isArray(records) || records.length === 0) return null;

  const timestamp = (record: T): number => {
    const recorded = record.recordedAt ? new Date(record.recordedAt).getTime() : Number.NaN;
    if (Number.isFinite(recorded)) return recorded;
    const created = record.createdAt ? new Date(record.createdAt).getTime() : Number.NaN;
    return Number.isFinite(created) ? created : Number.NEGATIVE_INFINITY;
  };

  return records.reduce((latest, current) =>
    timestamp(current) > timestamp(latest) ? current : latest
  );
}
