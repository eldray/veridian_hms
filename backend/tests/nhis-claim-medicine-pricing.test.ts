import { describe, expect, it, vi } from 'vitest';
import { InsuranceClaimService } from '../src/modules/insuranceClaim/InsuranceClaimService';

/**
 * The two places a claim's money is decided after the tariff table or the medicine list moves:
 * saving the lines of a draft, and finalizing it. Both were refusing or silently under-pricing —
 * the medicine list imported from NHIS carries no authorisation column at all, and the G-DRG tariff
 * is edited in place without rewriting the drafts that were priced from the old figure.
 */
describe('NHIS claim medicine pricing', () => {
  const policyDate = new Date('2026-10-24T10:00:00.000Z');

  function setupDraft(opts: { authorizationRequired: boolean | null } = { authorizationRequired: null }, dispensedQuantity = 30) {
    const claim = {
      id: 'claim-1',
      billId: null,
      insuranceProviderId: 'nhis-1',
      corporateAccountId: null,
      status: 'draft',
      metadata: {},
      totalClaimAmount: 28.7,
      InsuranceProvider: { id: 'nhis-1', type: 'nhis' },
      Attendance: {
        id: 'attendance-1',
        patientId: 'patient-1',
        dateTime: policyDate,
        Admission: null,
        Medication: [{
          id: 'med-1',
          name: 'Amoxicillin 500mg capsules',
          status: 'dispensed',
          dispensedAt: policyDate,
          quantity: 30,
          dispensedQuantity,
          serviceCatalogId: 'service-1',
          StockItem: { id: 'stock-1', drugCode: 'NHIS-MED-1', name: 'Amoxicillin 500mg' },
          ServiceCatalog: { id: 'service-1', code: 'NHIS-MED-1' },
        }],
      },
    };
    const prisma: any = {
      insuranceClaim: {
        findUnique: vi.fn()
          .mockResolvedValueOnce(claim)
          .mockResolvedValueOnce({ ...claim, items: [] }),
        update: vi.fn().mockResolvedValue(claim),
      },
      serviceCatalog: {
        findMany: vi.fn().mockResolvedValue([{ id: 'service-1' }]),
        findFirst: vi.fn().mockResolvedValue({
          code: 'NHIS-MED-1',
          StockItem: {
            id: 'stock-1',
            drugCode: 'NHIS-MED-1', isNHISCovered: true,
            payerRules: [{
              isCovered: true,
              authorizationRequired: opts.authorizationRequired,
              prescribingLevel: 'A',
              effectiveFrom: new Date('2026-01-01'),
              effectiveTo: null,
              tariffPrice: null,
              copaymentMode: null,
              copaymentAmount: null,
              copaymentPercentage: null,
            }],
          },
          pricing: [{ cashPrice: 12.5, nhisPrice: 5 }],
        }),
      },
      diagnosis: { findMany: vi.fn().mockResolvedValue([]) },
      gDRGTariff: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue({ id: 'tariff-1', nhiaTariff: 28.7, nhisServiceCode: 'OPDC-06' }),
      },
      preAuthorisationRequest: { findMany: vi.fn().mockResolvedValue([]) },
      insuranceClaimItem: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        createMany: vi.fn().mockResolvedValue({ count: 2 }),
        update: vi.fn().mockResolvedValue({}),
      },
    };
    const tx: any = {
      insuranceClaimItem: prisma.insuranceClaimItem,
      insuranceClaim: { update: prisma.insuranceClaim.update },
      auditLog: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockResolvedValue({ id: 'audit-1' }),
      },
      $queryRawUnsafe: vi.fn().mockResolvedValue([{ locked: 1 }]),
    };
    prisma.$transaction = vi.fn(async (callback: any) => callback(tx));
    return { service: new InsuranceClaimService(prisma), prisma, tx };
  }

  const draftLines = () => [
    { itemCategory: 'gdrg', code: 'OPDC06A', description: 'G-DRG OPDC06A', quantity: 1 },
    { itemCategory: 'medicine', code: 'NHIS-MED-1', description: 'Amoxicillin 500mg capsules', quantity: 30 },
  ];

  it('allows a covered medicine when prior authorisation is blank (Not Required)', async () => {
    const { service, tx } = setupDraft({ authorizationRequired: null });

    await service.replaceClaimItems('claim-1', draftLines(), 'user-1');

    const saved = tx.insuranceClaimItem.createMany.mock.calls[0][0].data;
    const medicine = saved.find((row: any) => row.itemCategory === 'medicine');
    expect(medicine.unitPrice).toBe(5);
    expect(medicine.lineTotal).toBe(150);
  });

  it('prices a covered medicine when the payer rule explicitly confirms prior authorisation is not required', async () => {
    const { service, tx } = setupDraft({ authorizationRequired: false });

    await service.replaceClaimItems('claim-1', draftLines(), 'user-1');

    const saved = tx.insuranceClaimItem.createMany.mock.calls[0][0].data;
    const medicine = saved.find((row: any) => row.itemCategory === 'medicine');
    expect(medicine.unitPrice).toBe(5);
    expect(medicine.lineTotal).toBe(150);
    expect(tx.insuranceClaim.update.mock.calls[0][0].data.totalClaimAmount).toBe(178.7);
  });

  it('re-prices NHIS investigation lines from Service Catalog and includes them in the saved claim total', async () => {
    const { service, prisma, tx } = setupDraft({ authorizationRequired: false });
    prisma.serviceCatalog.findMany = vi.fn().mockResolvedValue([{ id: 'service-1' }, { id: 'service-lab' }]);
    prisma.serviceCatalog.findFirst = vi.fn().mockImplementation(async ({ where }: any) => {
      if (where?.nhisServiceCode === 'INVE02D') {
        return {
          id: 'service-lab',
          isNHISCovered: true,
          nhisServiceCode: 'INVE02D',
          pricing: [{ nhisPrice: 18.25 }],
        };
      }
      return {
        code: 'NHIS-MED-1',
        StockItem: {
          id: 'stock-1',
          drugCode: 'NHIS-MED-1',
          isNHISCovered: true,
          payerRules: [{
            isCovered: true,
            authorizationRequired: false,
            prescribingLevel: 'A',
            effectiveFrom: new Date('2026-01-01'),
            effectiveTo: null,
            tariffPrice: null,
            copaymentMode: null,
            copaymentAmount: null,
            copaymentPercentage: null,
          }],
        },
        pricing: [{ cashPrice: 12.5, nhisPrice: 5 }],
      };
    });

    await service.replaceClaimItems('claim-1', [
      ...draftLines(),
      { itemCategory: 'investigation', code: 'INVE02D', description: '24hr Urine for Protein', quantity: 1, serviceCatalogId: 'service-lab' },
    ], 'user-1');

    const saved = tx.insuranceClaimItem.createMany.mock.calls[0][0].data;
    const investigation = saved.find((row: any) => row.itemCategory === 'investigation');
    expect(investigation).toMatchObject({ code: 'INVE02D', unitPrice: 18.25, lineTotal: 18.25, serviceCatalogId: 'service-lab' });
    expect(tx.insuranceClaim.update.mock.calls[0][0].data.totalClaimAmount).toBe(196.95);
  });

  it('allows the claims desk to enter a claim quantity without a supplied-quantity cap', async () => {
    const { service, tx } = setupDraft({ authorizationRequired: false }, 0);

    await service.replaceClaimItems('claim-1', draftLines(), 'user-1');

    const saved = tx.insuranceClaimItem.createMany.mock.calls[0][0].data;
    const medicine = saved.find((row: any) => row.itemCategory === 'medicine');
    expect(medicine.quantity).toBe(30);
    expect(medicine.unitPrice).toBe(5);
    expect(medicine.lineTotal).toBe(150);
  });

  it('still refuses a medicine whose payer rule explicitly requires prior authorisation', async () => {
    const { service, tx } = setupDraft({ authorizationRequired: true });

    await expect(service.replaceClaimItems('claim-1', draftLines(), 'user-1'))
      .rejects.toThrow(/prior authorisation|authorisation/i);
    expect(tx.insuranceClaimItem.createMany).not.toHaveBeenCalled();
  });

  it('keeps an uncovered dispensed medicine on the claim at zero quantity and zero value', async () => {
    const { service, prisma, tx } = setupDraft();
    prisma.serviceCatalog.findFirst = vi.fn().mockResolvedValue({
      code: 'NHIS-MED-1',
      StockItem: { id: 'stock-1', drugCode: 'NHIS-MED-1', isNHISCovered: true, payerRules: [{ isCovered: false, authorizationRequired: null, prescribingLevel: 'A', effectiveFrom: null, effectiveTo: null }] },
      pricing: [{ cashPrice: 12.5, nhisPrice: 5 }],
    });

    const lines = draftLines();
    lines[1].quantity = 0;
    await service.replaceClaimItems('claim-1', lines, 'user-1');
    const saved = tx.insuranceClaimItem.createMany.mock.calls[0][0].data;
    const medicine = saved.find((row: any) => row.itemCategory === 'medicine');
    expect(medicine.quantity).toBe(0);
    expect(medicine.unitPrice).toBe(0);
    expect(medicine.lineTotal).toBe(0);
  });

  it('allows a claims officer to correct a brand line to a covered NHIS generic code', async () => {
    const { service, prisma, tx } = setupDraft({ authorizationRequired: false }, 12);
    prisma.serviceCatalog.findFirst = vi.fn().mockResolvedValue({
      code: 'ART-LUM-20-120',
      StockItem: {
        id: 'generic-stock', drugCode: 'ART-LUM-20-120', isNHISCovered: true,
        payerRules: [{
          isCovered: true, authorizationRequired: false, prescribingLevel: 'A',
          effectiveFrom: new Date('2026-01-01'), effectiveTo: null,
          tariffPrice: 5, copaymentMode: null, copaymentAmount: null, copaymentPercentage: null,
        }],
      },
      pricing: [{ cashPrice: 12.5, nhisPrice: 5 }],
    });
    const lines = draftLines();
    lines[1] = {
      ...lines[1],
      code: 'ART-LUM-20-120',
      description: 'Artemether Lumefantrine 20/120mg, 24s',
      medicationId: 'med-1',
      quantity: 2,
    };

    await service.replaceClaimItems('claim-1', lines, 'user-1');
    const saved = tx.insuranceClaimItem.createMany.mock.calls[0][0].data;
    const medicine = saved.find((row: any) => row.itemCategory === 'medicine');
    expect(medicine.code).toBe('ART-LUM-20-120');
    expect(medicine.description).toBe('Artemether Lumefantrine 20/120mg, 24s');
    expect(medicine.quantity).toBe(2);
    expect(medicine.unitPrice).toBe(5);
    expect(medicine.lineTotal).toBe(10);
    expect(medicine.medicationId).toBe('med-1');
  });

  it('allows a dispensed prescription to remain at zero while awaiting claims review', async () => {
    const { service, tx } = setupDraft({ authorizationRequired: false }, 12);
    const lines = draftLines();
    lines[1].quantity = 0;
    await service.replaceClaimItems('claim-1', lines, 'user-1');
    const saved = tx.insuranceClaimItem.createMany.mock.calls[0][0].data;
    const medicine = saved.find((row: any) => row.itemCategory === 'medicine');
    expect(medicine.quantity).toBe(0);
    expect(medicine.lineTotal).toBe(0);
  });

  /**
   * Medicines with no payer rule remain visible for claims review at zero quantity/value.
   * They can be corrected to a valid NHIS catalogue mapping without changing the source prescription.
   */
  it('retains a medicine with no NHIS payer rule as a zero-quantity review line', async () => {
    const { service, tx } = setupDraft();
    const lines = draftLines();
    lines[1] = { ...lines[1], quantity: 0 };
    await service.replaceClaimItems('claim-1', lines, 'user-1');
    const saved = tx.insuranceClaimItem.createMany.mock.calls[0][0].data;
    const medicine = saved.find((row: any) => row.itemCategory === 'medicine');
    expect(medicine.quantity).toBe(0);
    expect(medicine.unitPrice).toBe(0);
    expect(medicine.lineTotal).toBe(0);
  });
});

describe('NHIS claim finalization re-prices the G-DRG to the current tariff', () => {
  const draft = (items: any[], overrides: Record<string, unknown> = {}) => ({
    id: 'claim-1',
    claimNumber: 'NHIS-1001',
    status: 'draft',
    insuranceProviderId: 'nhis-1',
    totalClaimAmount: 30,
    createdAt: new Date('2026-10-24T10:00:00.000Z'),
    InsuranceProvider: { type: 'nhis' },
    typeOfService: 'OPD',
    mdcCode: 'OPDC',
    serviceOutcome: 'DISC',
    principalGDRG: 'OPDC06A',
    Attendance: { dateTime: new Date('2026-10-24T10:00:00.000Z'), Admission: null },
    items,
    ...overrides,
  });

  function setupFinalize(claim: any, tariff: any) {
    const lineUpdates: any[] = [];
    const claimUpdates: any[] = [];
    const prisma: any = {
      insuranceClaim: {
        findUnique: vi.fn().mockResolvedValue(claim),
        update: vi.fn(async (args: any) => {
          claimUpdates.push(args);
          return { ...claim, status: args.data.status ?? claim.status };
        }),
      },
      insuranceClaimItem: {
        update: vi.fn(async (args: any) => {
          lineUpdates.push(args);
          return args;
        }),
      },
      gDRGTariff: { findFirst: vi.fn().mockResolvedValue(tariff) },
    };
    prisma.$transaction = vi.fn(async (operations: any[]) => Promise.all(operations));
    return { service: new InsuranceClaimService(prisma), prisma, lineUpdates, claimUpdates };
  }

  const pricedLines = () => [
    { id: 'line-gdrg', itemCategory: 'gdrg', code: 'OPDC06A', lineTotal: 24 },
    { id: 'line-med', itemCategory: 'medicine', code: 'NHIS-MED-1', lineTotal: 6 },
  ];

  /** The re-price writes the claim header total before the status flip, so find it by field. */
  const totalWrites = (claimUpdates: any[]) =>
    claimUpdates.filter((args: any) => args.data.totalClaimAmount !== undefined);

  it('rewrites the G-DRG line and the claim total from the tariff now in force', async () => {
    const { service, prisma, lineUpdates, claimUpdates } = setupFinalize(draft(pricedLines()), { id: 'tariff-2', nhiaTariff: 28.7 });

    await service.finalizeClaim('claim-1', 'user-1');

    expect(lineUpdates).toEqual([{
      where: { id: 'line-gdrg' },
      data: { unitPrice: 28.7, lineTotal: 28.7, gdrgTariffId: 'tariff-2' },
    }]);
    expect(totalWrites(claimUpdates).map((args: any) => args.data.totalClaimAmount)).toEqual([34.7]);
    expect(prisma.insuranceClaim.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'finalized' }) }),
    );
  });

  it('prices through updateClaimStatus too, so both finalize routes agree', async () => {
    const { service, claimUpdates } = setupFinalize(draft(pricedLines()), { id: 'tariff-2', nhiaTariff: 28.7 });

    await service.updateClaimStatus('claim-1', 'finalized', undefined, 'user-1');

    expect(totalWrites(claimUpdates).map((args: any) => args.data.totalClaimAmount)).toEqual([34.7]);
  });

  it('writes nothing when the draft already carries the tariff in force', async () => {
    const { service, prisma, lineUpdates, claimUpdates } = setupFinalize(
      draft([
        { id: 'line-gdrg', itemCategory: 'gdrg', code: 'OPDC06A', lineTotal: 28.7 },
        { id: 'line-med', itemCategory: 'medicine', code: 'NHIS-MED-1', lineTotal: 6 },
      ], { totalClaimAmount: 34.7 }),
      { id: 'tariff-1', nhiaTariff: 28.7 },
    );

    await service.finalizeClaim('claim-1', 'user-1');

    expect(lineUpdates).toHaveLength(0);
    expect(totalWrites(claimUpdates)).toHaveLength(0);
    expect(prisma.insuranceClaimItem.update).not.toHaveBeenCalled();
  });

  it('leaves a claim whose code no longer has a tariff row in force at the price it carries', async () => {
    const { service, prisma, lineUpdates, claimUpdates } = setupFinalize(draft(pricedLines()), null);

    await service.finalizeClaim('claim-1', 'user-1');

    expect(lineUpdates).toHaveLength(0);
    expect(totalWrites(claimUpdates)).toHaveLength(0);
    expect(prisma.insuranceClaim.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'finalized' }) }),
    );
  });

  it('does not re-price a private claim', async () => {
    const { service, prisma, lineUpdates, claimUpdates } = setupFinalize(
      draft(pricedLines(), { InsuranceProvider: { type: 'private' }, mdcCode: null, principalGDRG: null, serviceOutcome: null }),
      { id: 'tariff-2', nhiaTariff: 28.7 },
    );

    await service.finalizeClaim('claim-1', 'user-1');

    expect(prisma.gDRGTariff.findFirst).not.toHaveBeenCalled();
    expect(lineUpdates).toHaveLength(0);
    expect(totalWrites(claimUpdates)).toHaveLength(0);
  });

  it('reads the tariff as at the service date, not the day the claim is submitted', async () => {
    const { service, prisma } = setupFinalize(draft(pricedLines()), { id: 'tariff-1', nhiaTariff: 24 });

    await service.finalizeClaim('claim-1', 'user-1');

    expect(prisma.gDRGTariff.findFirst.mock.calls[0][0].where).toMatchObject({
      gdrgCode: 'OPDC06A',
      isActive: true,
      effectiveFrom: { lte: new Date('2026-10-24T10:00:00.000Z') },
    });
  });
});
