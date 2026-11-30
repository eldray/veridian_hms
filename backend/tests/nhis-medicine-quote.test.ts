import { describe, expect, it, vi } from 'vitest';
import { InsuranceClaimService } from '../src/modules/insuranceClaim/InsuranceClaimService';

/**
 * The claim form used to list every drug the encounter prescribed, priced at nothing, and then refuse
 * the save for each one the scheme does not pay. The payer quote is now the only medicine source, so
 * what the desk can pick is exactly what the payer will fund, at the amount it funds it at.
 */
const serviceDate = new Date('2026-10-24T10:00:00.000Z');

const dispensed = (stockItemId: string, name = `Medicine ${stockItemId}`, quantity = 2): any => ({
  id: `med-${stockItemId}`, name, status: 'dispensed', quantity, stockItemId,
});

const rule = (stockItemId: string, extra: Record<string, any> = {}): any => ({
  stockItemId,
  isCovered: true,
  authorizationRequired: false,
  prescribingLevel: 'A',
  effectiveFrom: new Date('2025-03-01'),
  effectiveTo: null,
  tariffPrice: 4,
  copaymentMode: 'none',
  copaymentAmount: null,
  copaymentPercentage: null,
  ...extra,
});

const catalog = (stockItemId: string, cashPrice = 6, nhisPrice = 5): any => ({
  id: `cat-${stockItemId}`,
  code: `MED-${stockItemId}`,
  stockItemId,
  pricing: [{ cashPrice, nhisPrice }],
});

/** Runs the quote against one claim whose attendance carries the given medicines. */
function quote(medicines: any[], rules: any[] = [], catalogs: any[] = []) {
  const claim = {
    insuranceProviderId: 'nhis-1',
    Attendance: {
      dateTime: serviceDate,
      insuranceProviderId: 'nhis-1',
      Admission: null,
      Medication: medicines.map((m) => ({
        dosage: '1 tablet',
        frequency: 'BD',
        duration: '5 days',
        dispensedAt: m.status === 'dispensed' ? serviceDate : null,
        serviceCatalogId: `cat-${m.stockItemId}`,
        StockItem: { id: m.stockItemId, drugCode: `CODE-${m.stockItemId}`, isNHISCovered: m.isNHISCovered ?? true, name: m.name, unitOfMeasure: 'tablet' },
        ...m,
      })),
    },
  };

  const prisma: any = {
    insuranceClaim: { findUnique: vi.fn().mockResolvedValue(claim) },
    stockItemPayerRule: { findMany: vi.fn().mockResolvedValue(rules) },
    serviceCatalog: { findMany: vi.fn().mockResolvedValue(catalogs) },
  };
  const service = new InsuranceClaimService(prisma);
  return { prisma, run: () => service.listNHISClaimableMedicines('claim-1') };
}

describe('the NHIS claim medicine quote', () => {
  it('prices a dispensed medicine the scheme covers at its NHIS share', async () => {
    const { prisma, run } = quote([dispensed('s1')], [rule('s1')], [catalog('s1')]);

    const result = await run();

    expect(result.medicines).toHaveLength(1);
    expect(result.medicines[0]).toMatchObject({
      code: 'CODE-s1',
      description: 'Medicine s1',
      quantity: 2,
      unitPrice: 4,
      lineTotal: 8,
      date: '2026-10-24',
      prescription: '1 tablet BD x 5 days',
    });
    expect(result.unclaimable).toEqual([]);
    expect(result.reviewWarnings).toHaveLength(1);
    expect(result.reviewWarnings[0].reason).toMatch(/restricted to CHPS/i);
    // The quote is read against the claim's own payer, not a hard-coded NHIS id.
    expect(prisma.stockItemPayerRule.findMany.mock.calls[0][0].where.insuranceProviderId).toBe('nhis-1');
  });

  it('keeps a medicine claimable when its payer rule requires prior authorisation and marks it for claims review', async () => {
    const { run } = quote([dispensed('s1')], [rule('s1', { authorizationRequired: true })], [catalog('s1')]);

    const result = await run();

    expect(result.medicines).toHaveLength(1);
    expect(result.medicines[0].authorizationRequired).toBe(true);
    expect(result.unclaimable).toEqual([]);
  });

  it('treats a blank prior-authorisation setting as Not Required', async () => {
    const { run } = quote([dispensed('s1')], [rule('s1', { authorizationRequired: null })], [catalog('s1')]);

    const result = await run();

    expect(result.medicines).toHaveLength(1);
    expect(result.medicines[0].authorizationRequired).toBe(false);
    expect(result.unclaimable).toEqual([]);
  });

  it('leaves out a dispensed medicine with no NHIS payer rule and says why', async () => {
    const { run } = quote([dispensed('s1', 'Magnesium Oxide Tablet, 400mg')], [], [catalog('s1')]);

    const result = await run();

    expect(result.medicines).toEqual([]);
    expect(result.unclaimable).toEqual([
      { code: 'CODE-s1', description: 'Magnesium Oxide Tablet, 400mg', reason: 'is not on the NHIS medicine list' },
    ]);
  });

  it('leaves out a medicine the scheme marks not covered', async () => {
    const { run } = quote([dispensed('s1')], [rule('s1', { isCovered: false })], [catalog('s1')]);

    const result = await run();

    expect(result.medicines).toEqual([]);
    expect(result.unclaimable[0].reason).toBe('is on the NHIS list but marked not covered');
  });

  it('keeps a prescription the pharmacy never handed over as a zero-quantity claim line', async () => {
    const { run } = quote(
      [{ id: 'med-s1', name: 'Amoxicillin Capsule 500mg', status: 'prescribed', quantity: 21, stockItemId: 's1' }],
      [rule('s1')],
      [catalog('s1')],
    );

    const result = await run();

    expect(result.medicines).toHaveLength(1);
    expect(result.medicines[0]).toMatchObject({
      medicationId: 'med-s1', code: 'CODE-s1', quantity: 0, unitPrice: 0, lineTotal: 0, sourceStatus: 'prescribed',
    });
    expect(result.unclaimable).toEqual([]);
  });

  it('does not include a cancelled prescription in the claim quote', async () => {
    const { run } = quote([{ id: 'med-s1', name: 'Cancelled medicine', status: 'cancelled', quantity: 21, stockItemId: 's1' }]);
    const result = await run();
    expect(result.medicines).toEqual([]);
    expect(result.unclaimable).toEqual([]);
  });

  it('leaves out a covered medicine with no active cash price to allocate against', async () => {
    const { run } = quote([dispensed('s1')], [rule('s1')], []);

    const result = await run();

    expect(result.medicines).toEqual([]);
    expect(result.unclaimable[0].reason).toBe('has no active cash price configured');
  });

  it('leaves out a covered medicine with no tariff anywhere, which is what makes a line price zero', async () => {
    const { run } = quote(
      [dispensed('s1')],
      [rule('s1', { tariffPrice: null })],
      [{ id: 'cat-s1', code: 'MED-s1', stockItemId: 's1', pricing: [{ cashPrice: 6, nhisPrice: 0 }] }],
    );

    const result = await run();

    expect(result.medicines).toEqual([]);
    expect(result.unclaimable[0].reason).toBe('has no NHIS tariff configured');
  });

  it('marks a covered medicine unclaimable when a legacy positive co-payment rule remains configured', async () => {
    const { run } = quote(
      [dispensed('s1', 'Paracetamol Tablet 500mg', 4)],
      [rule('s1', { tariffPrice: 8, copaymentMode: 'percentage', copaymentPercentage: 25 })],
      [catalog('s1', 10, 8)],
    );

    const result = await run();

    expect(result.medicines).toEqual([]);
    expect(result.unclaimable[0].reason).toMatch(/NHIA does not permit a co-payment/i);
  });

  it('falls back to the active NHIS price when the payer rule carries no tariff', async () => {
    const { run } = quote([dispensed('s1')], [rule('s1', { tariffPrice: null })], [catalog('s1', 6, 5)]);

    const result = await run();

    expect(result.medicines[0]).toMatchObject({ unitPrice: 5, lineTotal: 10 });
  });


  it('keeps a covered dispensed medicine available to the claim form when its NHIS level does not match the facility', async () => {
    const { run } = quote([dispensed('s1')], [rule('s1', { prescribingLevel: 'D' })], [catalog('s1')]);

    const result = await run();

    expect(result.medicines).toHaveLength(1);
    expect(result.reviewWarnings).toHaveLength(1);
    expect(result.reviewWarnings[0]).toMatchObject({
      code: 'CODE-s1',
      prescribingLevel: 'D',
      resolution: 'Pending claims review',
    });
    expect(result.reviewWarnings[0].reason).toMatch(/Secondary or Tertiary hospitals/i);
  });

  it('refuses a rule whose prescribing level is missing, because the save would refuse it too', async () => {
    const { run } = quote([dispensed('s1')], [rule('s1', { prescribingLevel: null })], [catalog('s1')]);

    const result = await run();

    expect(result.medicines).toEqual([]);
    expect(result.unclaimable[0].reason).toBe('has no valid NHIS prescribing level configured');
  });

  it('refuses a rule that is not in force on the service date', async () => {
    const { run } = quote([dispensed('s1')], [rule('s1', { effectiveFrom: new Date('2027-01-01') })], [catalog('s1')]);

    const result = await run();

    expect(result.medicines).toEqual([]);
    expect(result.unclaimable[0].reason).toBe('its payer rule is not in force on the service date');
  });

  it('reports an admission priced from its admission date, the same day the claim header uses', async () => {
    const admissionDate = new Date('2026-10-20T08:00:00.000Z');
    const medicines = [dispensed('s1')];
    const claim = {
      insuranceProviderId: 'nhis-1',
      Attendance: {
        dateTime: serviceDate,
        insuranceProviderId: 'nhis-1',
        Admission: { admissionDate },
        Medication: medicines.map((m) => ({
          ...m, dosage: null, frequency: null, duration: null,
          dispensedAt: serviceDate, serviceCatalogId: 'cat-s1',
          StockItem: { id: 's1', drugCode: 'CODE-s1', isNHISCovered: true, name: m.name, unitOfMeasure: 'tablet' },
        })),
      },
    };
    const prisma: any = {
      insuranceClaim: { findUnique: vi.fn().mockResolvedValue(claim) },
      stockItemPayerRule: { findMany: vi.fn().mockResolvedValue([rule('s1')]) },
      serviceCatalog: { findMany: vi.fn().mockResolvedValue([catalog('s1')]) },
    };

    const result = await new InsuranceClaimService(prisma).listNHISClaimableMedicines('claim-1');

    expect(result.serviceDate).toBe('2026-10-20');
    expect(result.medicines[0].date).toBe('2026-10-24');
  });

  it('returns nothing for a claim with no medicines rather than throwing', async () => {
    const { run } = quote([]);

    const result = await run();

    expect(result).toEqual({ serviceDate: null, medicines: [], unclaimable: [], reviewWarnings: [] });
  });
});
