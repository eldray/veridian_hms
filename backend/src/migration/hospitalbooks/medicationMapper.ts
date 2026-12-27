import { LegacyRow, dateOf, field, isImplausibleDate, num, text } from './legacyRow';
import { resolveLegacyActorId } from './legacyActor';

const LEGACY_SYSTEM_START = new Date('2020-09-01T00:00:00Z');
const truthy = (v: unknown) => v === true || v === 1 || v === '1' || String(v).toLowerCase() === 'true';

export const normalizeName = (name: string | null | undefined) => (name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export type MedicationLookups = {
  products: Map<string, string>; // Product_ID -> name
  productTypes: Map<string, { name: string | null; productId: string | null }>;
  packages: Map<string, { typeId: string | null; packageId: string | null }>; // Product_Package_ID
  packageUnits: Map<string, { description: string | null; qty: number | null }>;
  dosage: Map<string, string>; frequency: Map<string, string>; originalFrequency: Map<string, string>; legacyFrequency: Map<string, string>; route: Map<string, string>; form: Map<string, string>;
};

const FREQUENCY_CODES: Record<string, string> = {
  od: 'OD', daily: 'OD', oncedaily: 'OD', onceaday: 'OD', every24hours: 'OD',
  bd: 'BD', bid: 'BD', twicedaily: 'BD', twiceaday: 'BD', every12hours: 'BD',
  tds: 'TDS', tid: 'TDS', threetimesdaily: 'TDS', every8hours: 'TDS',
  qid: 'QID', qds: 'QID', fourtimesdaily: 'QID', every6hours: 'QID',
  stat: 'STAT', st: 'STAT', once: 'STAT', onetime: 'STAT', singledose: 'STAT',
  prn: 'PRN', sos: 'SOS', nocte: 'NOCTE', mane: 'MANE',
  qod: 'QOD', alternatedays: 'QOD', everyotherday: 'QOD',
  '0hrs': '0 HRS', '0hr': '0 HRS', '0h': '0 HRS',
  '12hrs': '12 HRS', '12hr': '12 HRS', '12h': '12 HRS',
  '24hrs': '24 HRS', '24hr': '24 HRS', '24h': '24 HRS',
};
const normalizeLegacyFrequency = (value: unknown): string | null => {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const key = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  return FREQUENCY_CODES[key] ?? raw.toUpperCase();
};

export function buildMedicationLookups(t: Record<string, LegacyRow[]>): MedicationLookups {
  const map = (rows: LegacyRow[] | undefined, idField: string, valueFields: string[]) => {
    const m = new Map<string, string>();
    for (const r of rows ?? []) {
      const id = text(field(r, idField));
      const v = valueFields.map(f => text(field(r, f))).find(x => x);
      if (id && v) m.set(id, v);
    }
    return m;
  };
  const productTypes = new Map<string, { name: string | null; productId: string | null }>();
  for (const r of t.Product_Types ?? []) { const id = text(field(r, 'Product_Type_ID')); if (id) productTypes.set(id, { name: text(field(r, 'Name')), productId: text(field(r, 'Product_ID')) }); }
  const packages = new Map<string, { typeId: string | null; packageId: string | null }>();
  for (const r of t.Product_Packages ?? []) { const id = text(field(r, 'Product_Package_ID')); if (id) packages.set(id, { typeId: text(field(r, 'Product_Type_ID')), packageId: text(field(r, 'Package_ID')) }); }
  const packageUnits = new Map<string, { description: string | null; qty: number | null }>();
  for (const r of t.Packages ?? []) { const id = text(field(r, 'Package_ID')); if (id) packageUnits.set(id, { description: text(field(r, 'Description')), qty: num(field(r, 'Qty')) }); }
  return {
    products: map(t.Products, 'Product_ID', ['Name']), productTypes, packages, packageUnits,
    dosage: map(t.DosageTable, 'DosageID', ['Description', 'Code']),
    // Preserve the original description-first value for safe comparison by the guarded repair.
    originalFrequency: map(t.FrequencyTable, 'FrequencyID', ['Description', 'Name', 'Code']),
    // A real code or recognizable name takes priority; timing labels (0/12/24 hours) are
    // retained as administration-time markers, not incorrectly converted to daily frequencies.
    frequency: (() => {
      const result = new Map<string, string>();
      for (const row of t.FrequencyTable ?? []) {
        const id = text(field(row, 'FrequencyID'));
        if (!id) continue;
        const code = normalizeLegacyFrequency(field(row, 'Code'));
        const name = normalizeLegacyFrequency(field(row, 'Name'));
        const description = normalizeLegacyFrequency(field(row, 'Description'));
        const value = code ?? name ?? description;
        if (value) result.set(id, value);
      }
      return result;
    })(),
    legacyFrequency: map(t.FrequencyTable, 'FrequencyID', ['Name', 'Description', 'Code']),
    route: map(t.ROATable, 'ROAID', ['Description']), form: map(t.ProductFormTable, 'FormID', ['Description', 'Code']),
  };
}


const isUnspecified = (value: string | null): boolean =>
  !value || /^(?:unspecified|not specified|none|n\/?a|null|-)$/i.test(value.trim());

export function mapMedicationDirections(row: LegacyRow, lookups: MedicationLookups) {
  const dosageText = text(field(row, 'DosageID')) ? lookups.dosage.get(text(field(row, 'DosageID'))!) ?? null : null;
  const dose = text(field(row, 'Dose'));
  // Dose is the actual prescribed instruction. DosageID=0 is only the lookup label "Unspecified";
  // appending that label made valid directions read, for example, "1500 i.u Unspecified".
  const dosage = dose ?? (isUnspecified(dosageText) ? null : dosageText);
  const frequencyId = text(field(row, 'Frequency'));
  const frequencyValue = frequencyId && frequencyId !== '-1' ? lookups.frequency.get(frequencyId) ?? null : null;
  const frequency = isUnspecified(frequencyValue) ? null : frequencyValue;
  const routeId = text(field(row, 'ROAID'));
  const routeValue = routeId ? lookups.route.get(routeId) ?? null : null;
  const route = isUnspecified(routeValue) ? null : routeValue;
  return { dosage, frequency, route };
}

export type MappedMedication = {
  id: string; attendanceId: string; stockItemId: string | null; name: string; dosage: string | null; frequency: string | null; duration: string | null;
  quantity: number; route: string | null; instructions: string | null; status: 'prescribed' | 'cancelled'; prescribedAt: Date; dispensedAt: Date | null;
  prescribedById: string; notes: string; createdAt: Date;
};
export type PlannedMedication = { sourceKey: string; action: 'create' | 'already_imported' | 'skipped'; data: MappedMedication | null; issues: string[] };
export type MedicationPlan = {
  items: PlannedMedication[];
  decodeTable: Record<string, number>;
  summary: { legacyRequests: number; create: number; alreadyImported: number; skipped: number; matchedToStock: number; stopped: number; issueCounts: Record<string, number> };
};

export function planMedications(input: {
  requests: LegacyRow[]; lookups: MedicationLookups;
  attendanceMap: Map<string, string>; attendanceDates: Map<string, Date>;
  stockByName: Map<string, string | null>; // normalized name -> StockItem id (null when the name is ambiguous)
  alreadyMapped: Map<string, string>; systemUserId: string; legacyUsers?: Map<string, string>; now: Date; newId: () => string;
}): MedicationPlan {
  const issueCounts: Record<string, number> = {};
  const count = (i: string) => { issueCounts[i] = (issueCounts[i] || 0) + 1; };
  const decodeTable: Record<string, number> = {};
  const L = input.lookups;
  const items: PlannedMedication[] = [];
  let matched = 0, stopped = 0;

  for (const r of input.requests) {
    const key = text(field(r, 'request_id'));
    if (!key) { count('request_missing_id'); continue; }
    if (input.alreadyMapped.has(key)) { items.push({ sourceKey: key, action: 'already_imported', data: null, issues: [] }); continue; }
    const attendanceId = input.attendanceMap.get(text(field(r, 'attendance_id')) ?? '');
    if (!attendanceId) { count('attendance_not_imported'); items.push({ sourceKey: key, action: 'skipped', data: null, issues: ['attendance_not_imported'] }); continue; }
    const issues: string[] = [];

    const pkgId = text(field(r, 'product_package_id'));
    const pkg = pkgId ? L.packages.get(pkgId) : undefined;
    const type = pkg?.typeId ? L.productTypes.get(pkg.typeId) : undefined;
    const productName = type?.productId ? L.products.get(type.productId) ?? null : null;
    const baseName = type?.name ?? productName;
    if (!baseName) { issues.push('product_not_found'); count('product_not_found'); }
    const prefix = text(field(r, 'Prefix'));
    const name = baseName ? (prefix && !normalizeName(baseName).startsWith(normalizeName(prefix)) ? `${prefix} ${baseName}` : baseName) : `Legacy product package ${pkgId ?? '?'}`;
    const stockKey = normalizeName(baseName);
    const stockItemId = stockKey && input.stockByName.has(stockKey) ? input.stockByName.get(stockKey) ?? null : null;
    if (stockItemId) matched++; else { issues.push('stock_item_not_matched'); count('stock_item_not_matched'); }

    const directions = mapMedicationDirections(r, L);
    const { dosage, frequency, route } = directions;
    const days = num(field(r, 'Days')) ?? num(field(r, 'Duration'));
    const duration = days ? `${days} day${days === 1 ? '' : 's'}` : null;
    const form = text(field(r, 'FormID')) ? L.form.get(text(field(r, 'FormID'))!) ?? null : null;
    const instructions = text(field(r, 'dosage'));
    let quantity = Math.round(num(field(r, 'qty')) ?? 0);
    if (quantity < 1) { quantity = 1; issues.push('quantity_defaulted'); count('quantity_defaulted'); }

    const visitDate = input.attendanceDates.get(attendanceId) ?? input.now;
    let prescribedAt = dateOf(field(r, 'request_date')) ?? dateOf(field(r, 'EffectDate'));
    if (!prescribedAt || isImplausibleDate(prescribedAt, input.now, LEGACY_SYSTEM_START)) { if (prescribedAt) { issues.push('implausible_request_date'); count('implausible_request_date'); } prescribedAt = visitDate; }
    const isStopped = truthy(field(r, 'Stopped'));
    if (isStopped) stopped++;
    const status = isStopped ? 'cancelled' : 'prescribed';
    decodeTable[`Stopped=${isStopped ? 'yes' : 'no'} -> ${status}`] = (decodeTable[`Stopped=${isStopped ? 'yes' : 'no'} -> ${status}`] || 0) + 1;

    const created = dateOf(field(r, 'created_on'));
    items.push({
      sourceKey: key, action: 'create', issues,
      data: {
        id: input.newId(), attendanceId, stockItemId, name, dosage, frequency, duration, quantity, route,
        instructions: instructions ?? (form ? `Form: ${form}` : null), status, prescribedAt, dispensedAt: null,
        prescribedById: resolveLegacyActorId(r, input.legacyUsers, input.systemUserId),
        notes: `Historical HospitalBooks prescription ${key}${form ? `; form: ${form}` : ''}; legacy physician id: ${text(field(r, 'physician_id')) ?? 'n/a'}; legacy product package: ${pkgId ?? 'n/a'}; original quantity: ${text(field(r, 'qty')) ?? 'n/a'}`,
        createdAt: created && !isImplausibleDate(created, input.now, LEGACY_SYSTEM_START) ? created : prescribedAt,
      },
    });
  }
  const tally = (a: string) => items.filter(i => i.action === a).length;
  return { items, decodeTable, summary: { legacyRequests: input.requests.length, create: tally('create'), alreadyImported: tally('already_imported'), skipped: tally('skipped'), matchedToStock: matched, stopped, issueCounts } };
}
