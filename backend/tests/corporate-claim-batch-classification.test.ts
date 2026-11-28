import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/services/CounterService', () => ({
  getCounterService: () => ({ nextBatchNumber: () => 'BATCH-TEST-001' }),
}));

import { InsuranceClaimService } from '../src/modules/insuranceClaim/InsuranceClaimService';

const corporateClaim = {
  id: 'claim-1',
  claimNumber: 'CORP-001',
  status: 'finalized',
  totalClaimAmount: 90,
  batchId: null,
  insuranceProviderId: 'provider-1',
  corporateAccountId: 'corporate-account-1',
  InsuranceProvider: { type: 'private' },
  Attendance: { dateTime: new Date('2026-10-24T10:00:00.000Z') },
  items: [{ id: 'item-1' }],
};

describe('corporate claim batch classification', () => {
  it('creates a corporate batch when the provider record is typed private but the claim has a corporate account', async () => {
    const tx: any = {
      insuranceClaim: {
        findMany: vi.fn().mockResolvedValue([corporateClaim]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      claimBatch: {
        create: vi.fn().mockResolvedValue({ id: 'batch-1', insuranceType: 'corporate' }),
      },
    };
    const prisma: any = { $transaction: vi.fn(async (callback: any) => callback(tx)) };
    const service = new InsuranceClaimService(prisma);

    await service.createClaimBatch(['claim-1'], null, 'corporate', 'user-1');

    expect(tx.claimBatch.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        insuranceType: 'corporate',
        corporateAccountId: 'corporate-account-1',
        totalAmount: 90,
      }),
    }));
    expect(tx.insuranceClaim.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['claim-1'] } },
      data: { batchId: 'batch-1' },
    });
  });

  it('allows a corporate claim to be added to its matching generated batch', async () => {
    const batch = {
      id: 'batch-1',
      status: 'generated',
      insuranceType: 'corporate',
      insuranceProviderId: 'provider-1',
      corporateAccountId: 'corporate-account-1',
      periodYear: 2026,
      periodMonth: 10,
      totalAmount: 100,
    };
    const tx: any = {
      claimBatch: {
        findUnique: vi.fn()
          .mockResolvedValueOnce({ ...batch, claims: [] })
          .mockResolvedValueOnce({ ...batch, totalAmount: 190 }),
        update: vi.fn().mockResolvedValue({}),
      },
      insuranceClaim: {
        findMany: vi.fn().mockResolvedValue([{ ...corporateClaim, batchId: null }]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const prisma: any = { $transaction: vi.fn(async (callback: any) => callback(tx)) };
    const service = new InsuranceClaimService(prisma);

    await service.addClaimsToBatch('batch-1', ['claim-1']);

    expect(tx.claimBatch.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'batch-1' },
      data: expect.objectContaining({ totalAmount: 190 }),
    }));
    expect(tx.insuranceClaim.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['claim-1'] } },
      data: { batchId: 'batch-1' },
    });
  });
});
