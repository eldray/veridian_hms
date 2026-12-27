import { describe, expect, it } from 'vitest';
import { buildMedicationLookups, normalizeName, planMedications } from '../src/migration/hospitalbooks/medicationMapper';

// Invented data only.
const NOW = new Date('2026-12-25T12:00:00Z');
let n = 0;
const newId = () => `id-${++n}`;
const lookups = buildMedicationLookups({
  Products: [{ Product_ID: 1, Name: 'Paracetamol' }],
  Product_Types: [{ Product_Type_ID: 10, Product_ID: 1, Name: 'Paracetamol 500mg Tablet' }, { Product_Type_ID: 11, Product_ID: 1, Name: 'Ibuprofen 400mg' }],
  Product_Packages: [{ Product_Package_ID: 100, Product_Type_ID: 10, Package_ID: 1 }, { Product_Package_ID: 101, Product_Type_ID: 11, Package_ID: 1 }],
  Packages: [{ Package_ID: 1, Description: 'Strip', Qty: 10 }],
  DosageTable: [{ DosageID: 1, Code: 'TDS', Description: 'three times daily' }], FrequencyTable: [{ FrequencyID: 2, Name: 'Daily' }],
  ROATable: [{ ROAID: 1, Description: 'Oral' }], ProductFormTable: [{ FormID: 1, Description: 'Tablet' }],
});
const requests = [
  { request_id: 1, attendance_id: 100, request_date: '2025-02-01T09:00:00Z', product_package_id: 100, qty: 20, DosageID: 1, Dose: '1', ROAID: 1, FormID: 1, Days: 5, Stopped: false, Prefix: 'Tab.', physician_id: 7 },
  { request_id: 2, attendance_id: 100, request_date: '2012-02-01T09:00:00Z', product_package_id: 101, qty: 0, Stopped: true },
  { request_id: 3, attendance_id: 999, request_date: '2025-02-01T09:00:00Z', product_package_id: 100, qty: 1 },
  { request_id: 4, attendance_id: 100, request_date: '2025-02-01T09:00:00Z', product_package_id: 555, qty: 2 },
];
const base = {
  requests, lookups, attendanceMap: new Map([['100', 'att-100']]), attendanceDates: new Map([['att-100', new Date('2025-02-01T08:00:00Z')]]),
  stockByName: new Map<string, string | null>([[normalizeName('Paracetamol 500mg Tablet'), 'stock-1'], [normalizeName('Ibuprofen 400mg'), null]]),
  alreadyMapped: new Map<string, string>(), systemUserId: 'sys', now: NOW, newId,
};

describe('legacy prescriptions', () => {
  it('builds a historical prescription without claiming it was dispensed', () => {
    const plan = planMedications(base);
    const m = plan.items.find(i => i.sourceKey === '1')!.data!;
    expect(m).toMatchObject({ attendanceId: 'att-100', stockItemId: 'stock-1', name: 'Tab. Paracetamol 500mg Tablet', dosage: '1', route: 'Oral', duration: '5 days', quantity: 20, status: 'prescribed', prescribedById: 'sys' });
    expect(m.dispensedAt).toBeNull();
    expect(m.notes).toContain('legacy physician id: 7');
  });
  it('prefers standardized legacy frequency codes and does not append unspecified lookup labels to a supplied dose', () => {
    const directionLookups = buildMedicationLookups({
      DosageTable: [{ DosageID: 0, Code: '—', Description: 'Unspecified' }],
      FrequencyTable: [{ FrequencyID: 8, Code: 'TDS', Name: 'TIME', Description: 'Every 8 hours' }],
      ROATable: [{ ROAID: 0, Description: 'Unspecified' }],
    });
    const plan = planMedications({
      ...base,
      lookups: { ...lookups, dosage: directionLookups.dosage, frequency: directionLookups.frequency, legacyFrequency: directionLookups.legacyFrequency, route: directionLookups.route },
      requests: [{ request_id: 80, attendance_id: 100, product_package_id: 100, qty: 1, DosageID: 0, Dose: '1500 i.u', Frequency: 8, ROAID: 0 }],
    });
    expect(plan.items[0].data).toMatchObject({ dosage: '1500 i.u', frequency: 'TDS', route: null });
  });

  it('normalizes one-time and common administration intervals without guessing incomplete intervals', () => {
    const frequencyLookups = buildMedicationLookups({
      FrequencyTable: [
        { FrequencyID: 1, Name: 'ONE TIME', Description: 'One time' },
        { FrequencyID: 2, Name: 'EVERY SECOND', Description: 'Every second' },
        { FrequencyID: 3, Name: 'Twice daily', Description: 'Twice daily' },
        { FrequencyID: 4, Code: '0hrs', Name: '0 hrs', Description: '0 hours' },
        { FrequencyID: 5, Code: '12hrs', Name: '12 hrs', Description: '12 hours' },
        { FrequencyID: 6, Code: '24hrs', Name: '24 hrs', Description: '24 hours' },
      ],
    });
    expect(frequencyLookups.frequency.get('1')).toBe('STAT');
    expect(frequencyLookups.frequency.get('2')).toBe('EVERY SECOND');
    expect(frequencyLookups.frequency.get('3')).toBe('BD');
    expect(frequencyLookups.frequency.get('4')).toBe('0HR');
    expect(frequencyLookups.frequency.get('5')).toBe('12HRS');
    expect(frequencyLookups.frequency.get('6')).toBe('24RS');
    const migratedFrequencies = ['4', '5', '6'].map((frequencyId, index) => {
      const plan = planMedications({
        ...base,
        lookups: { ...lookups, frequency: frequencyLookups.frequency },
        requests: [{ request_id: 90 + index, attendance_id: 100, product_package_id: 100, qty: 1, Frequency: Number(frequencyId) }],
      });
      return plan.items[0].data?.frequency;
    });
    expect(migratedFrequencies).toEqual(['0HR', '12HRS', '24RS']);
  });

  it('cancels stopped prescriptions, defaults quantity, repairs dates and never links ambiguous stock names', () => {
    const plan = planMedications(base);
    const stopped = plan.items.find(i => i.sourceKey === '2')!;
    expect(stopped.data).toMatchObject({ status: 'cancelled', dispensedAt: null, quantity: 1, stockItemId: null });
    expect(stopped.issues).toEqual(expect.arrayContaining(['quantity_defaulted', 'implausible_request_date', 'stock_item_not_matched']));
    expect(stopped.data!.prescribedAt).toEqual(new Date('2025-02-01T08:00:00Z'));
  });
  it('skips unknown visits, keeps unknown products under a placeholder name, and is idempotent', () => {
    const plan = planMedications(base);
    expect(plan.items.find(i => i.sourceKey === '3')).toMatchObject({ action: 'skipped', issues: ['attendance_not_imported'] });
    expect(plan.items.find(i => i.sourceKey === '4')!.data!.name).toBe('Legacy product package 555');
    expect(planMedications({ ...base, alreadyMapped: new Map(requests.map(r => [String(r.request_id), 'x'])) }).summary.create).toBe(0);
  });
});
