import { LegacyRow, dateOf, field, num, text } from './legacyRow';

export function classifyWardType(name: string | null): string {
  const n = name ?? '';
  if (/icu|intensive|hdu/i.test(n)) return 'icu';
  if (/matern|labou?r|deliver|post.?natal|ante.?natal/i.test(n)) return 'maternity';
  if (/child|paed|pedi|neonat|nicu/i.test(n)) return 'paediatric';
  if (/private|vip|amenity/i.test(n)) return 'private';
  if (/surg|theatre|recovery/i.test(n)) return 'surgical';
  if (/\bmale\b|\bfemale\b|men|women/i.test(n)) return 'general';
  return 'general';
}

const truthy = (v: unknown) => v === true || v === 1 || v === '1' || String(v).toLowerCase() === 'true';

export type MappedWard = {
  wardName: string; wardType: string; totalBeds: number; occupiedBeds: number; isActive: boolean; isPending: boolean;
  dailyCashRate: number; description: string | null; createdAt: Date;
};
export type WardPlanItem = {
  sourceKey: string; action: 'create' | 'matched_existing' | 'already_imported' | 'skipped_placeholder' | 'error';
  legacyName: string | null;
  targetId: string | null; data: MappedWard | null; issues: string[];
  /** Legacy-only settings with no Veridian column; listed in the report so staff can re-enter them. */
  legacy: Record<string, unknown>;
};
export type BedPlanItem = {
  sourceKey: string; action: 'create' | 'matched_existing' | 'already_imported' | 'error';
  targetId: string | null; wardTargetId: string | null; bedNumber: string; issues: string[];
};
export type WardPlan = {
  wards: WardPlanItem[]; beds: BedPlanItem[];
  summary: { legacyWards: number; legacyBeds: number; createWards: number; matchedWards: number; skippedPlaceholders: number; createBeds: number; matchedBeds: number; alreadyImported: number; errors: number; issueCounts: Record<string, number> };
};

export function planWards(input: {
  wards: LegacyRow[]; beds: LegacyRow[];
  existingWards: { id: string; wardName: string }[];
  existingBeds: { wardId: string; bedNumber: string }[];
  alreadyMappedWards: Map<string, string>; alreadyMappedBeds: Map<string, string>;
  now: Date; newId: () => string;
}): WardPlan {
  const issueCounts: Record<string, number> = {};
  const count = (i: string) => { issueCounts[i] = (issueCounts[i] || 0) + 1; };
  const byName = new Map(input.existingWards.map(w => [w.wardName.trim().toLowerCase(), w.id]));
  const wardTarget = new Map<string, string>(input.alreadyMappedWards);
  const bedsPerWard = new Map<string, number>();
  for (const b of input.beds) { const w = text(field(b, 'WardID')); if (w) bedsPerWard.set(w, (bedsPerWard.get(w) || 0) + 1); }

  const wards: WardPlanItem[] = [];
  for (const row of input.wards) {
    const key = text(field(row, 'ward_id'));
    const name = text(field(row, 'name'));
    const legacy = { gender: text(field(row, 'GenderID')), minAge: num(field(row, 'MinAge')), maxAge: num(field(row, 'MaxAge')), autoCharge: truthy(field(row, 'AutoCharge')), rateServiceId: text(field(row, 'RateServiceID')), capacity: num(field(row, 'BedCapacity')) };
    if (!key || !name) { wards.push({ sourceKey: key ?? '(missing)', action: 'error', legacyName: name, targetId: null, data: null, issues: ['ward_missing_id_or_name'], legacy }); count('ward_missing_id_or_name'); continue; }
    // Ward 0 "NONE" is the legacy "no ward" placeholder, not a place patients stay.
    if (key === '0' || /^none$/i.test(name.trim())) { wards.push({ sourceKey: key, action: 'skipped_placeholder', legacyName: name, targetId: null, data: null, issues: [], legacy }); continue; }
    const mapped = input.alreadyMappedWards.get(key);
    if (mapped) { wards.push({ sourceKey: key, action: 'already_imported', legacyName: name, targetId: mapped, data: null, issues: [], legacy }); continue; }
    const existing = byName.get(name.trim().toLowerCase());
    if (existing) { wardTarget.set(key, existing); wards.push({ sourceKey: key, action: 'matched_existing', legacyName: name, targetId: existing, data: null, issues: ['ward_matched_existing_by_name'], legacy }); count('ward_matched_existing_by_name'); continue; }
    const issues: string[] = [];
    const bedCount = bedsPerWard.get(key) ?? 0;
    const capacity = num(field(row, 'BedCapacity')) ?? 0;
    if (capacity !== bedCount) { issues.push('capacity_differs_from_bed_list'); count('capacity_differs_from_bed_list'); }
    const id = input.newId();
    wardTarget.set(key, id);
    wards.push({
      sourceKey: key, action: 'create', legacyName: name, targetId: id, issues, legacy,
      data: {
        wardName: name.trim(), wardType: classifyWardType(name), totalBeds: Math.max(capacity, bedCount), occupiedBeds: 0,
        isActive: field(row, 'Active') === undefined || field(row, 'Active') === null ? true : truthy(field(row, 'Active')),
        isPending: false, dailyCashRate: num(field(row, 'BedRate')) ?? 0, description: text(field(row, 'remarks')), createdAt: dateOf(field(row, 'created_on')) ?? input.now,
      },
    });
  }

  const existingBedKeys = new Set(input.existingBeds.map(b => `${b.wardId}|${b.bedNumber.toLowerCase()}`));
  const seen = new Set<string>();
  const beds: BedPlanItem[] = [];
  for (const row of input.beds) {
    const key = text(field(row, 'BedID'));
    const legacyWard = text(field(row, 'WardID'));
    const name = text(field(row, 'BedName'));
    if (!key || !name) { beds.push({ sourceKey: key ?? '(missing)', action: 'error', targetId: null, wardTargetId: null, bedNumber: name ?? '', issues: ['bed_missing_id_or_name'] }); count('bed_missing_id_or_name'); continue; }
    const mapped = input.alreadyMappedBeds.get(key);
    const ward = legacyWard ? wardTarget.get(legacyWard) ?? null : null;
    if (mapped) { beds.push({ sourceKey: key, action: 'already_imported', targetId: mapped, wardTargetId: ward, bedNumber: name, issues: [] }); continue; }
    if (!ward) { beds.push({ sourceKey: key, action: 'error', targetId: null, wardTargetId: null, bedNumber: name, issues: ['bed_ward_not_found'] }); count('bed_ward_not_found'); continue; }
    let bedNumber = name.trim();
    const issues: string[] = [];
    if (seen.has(`${ward}|${bedNumber.toLowerCase()}`)) { bedNumber = `${bedNumber}-${key}`; issues.push('duplicate_bed_name_renamed'); count('duplicate_bed_name_renamed'); }
    seen.add(`${ward}|${bedNumber.toLowerCase()}`);
    if (existingBedKeys.has(`${ward}|${bedNumber.toLowerCase()}`)) {
      beds.push({ sourceKey: key, action: 'matched_existing', targetId: null, wardTargetId: ward, bedNumber, issues: ['bed_matched_existing'] });
      count('bed_matched_existing'); continue;
    }
    beds.push({ sourceKey: key, action: 'create', targetId: input.newId(), wardTargetId: ward, bedNumber, issues });
  }

  const t = (list: { action: string }[], a: string) => list.filter(i => i.action === a).length;
  return {
    wards, beds,
    summary: {
      legacyWards: input.wards.length, legacyBeds: input.beds.length,
      createWards: t(wards, 'create'), matchedWards: t(wards, 'matched_existing'), skippedPlaceholders: t(wards, 'skipped_placeholder'), createBeds: t(beds, 'create'), matchedBeds: t(beds, 'matched_existing'),
      alreadyImported: t(wards, 'already_imported') + t(beds, 'already_imported'), errors: t(wards, 'error') + t(beds, 'error'), issueCounts,
    },
  };
}
