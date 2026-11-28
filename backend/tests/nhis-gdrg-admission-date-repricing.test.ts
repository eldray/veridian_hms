import { describe, expect, it, vi } from 'vitest';
import { InsuranceClaimService } from '../src/modules/insuranceClaim/InsuranceClaimService';

describe('NHIS G-DRG finalization repricing date', () => {
  it('uses the admission date instead of the attendance date for inpatient claims', async () => {
    const attendanceDate = new Date('2026-01-02T10:00:00.000Z');
    const admissionDate = new Date('2025-12-31T08:00:00.000Z');
    const claim = {
      id: 'claim-ipd-1',
      principalGDRG: 'MEDI31A',
      totalClaimAmount: 100,
      createdAt: new Date('2026-01-03T10:00:00.000Z'),
      InsuranceProvider: { type: 'nhis' },
      Attendance: {
        dateTime: attendanceDate,
        Admission: { admissionDate },
      },
      items: [
        { id: 'gdrg-line-1', itemCategory: 'gdrg', code: 'MEDI31A', lineTotal: 100 },
        { id: 'medicine-line-1', itemCategory: 'medicine', code: 'MED-AMOX', lineTotal: 20 },
      ],
    };
    const tariffFindFirst = vi.fn().mockResolvedValue({ id: 'tariff-2025', nhiaTariff: 150 });
    const prisma: any = {
      insuranceClaim: {
        findUnique: vi.fn().mockResolvedValue(claim),
        update: vi.fn().mockResolvedValue({}),
      },
      insuranceClaimItem: { update: vi.fn().mockResolvedValue({}) },
      gDRGTariff: { findFirst: tariffFindFirst },
      $transaction: vi.fn(async (operations: Promise<unknown>[]) => Promise.all(operations)),
    };
    const service = new InsuranceClaimService(prisma);

    await (service as any).repriceGdrgLineAtFinalize('claim-ipd-1');

    expect(tariffFindFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        gdrgCode: 'MEDI31A',
        effectiveFrom: { lte: admissionDate },
      }),
    }));
    expect(prisma.insuranceClaimItem.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { unitPrice: 150, lineTotal: 150, gdrgTariffId: 'tariff-2025' },
    }));
    expect(prisma.insuranceClaim.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { totalClaimAmount: 170 },
    }));
  });
});
