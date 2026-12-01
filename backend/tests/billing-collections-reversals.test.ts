import { describe, expect, it, vi } from 'vitest';
import { BillingService } from '../src/modules/billing/BillingService';
import { BillingRepository } from '../src/modules/billing/BillingRepository';

const cashier = { id: 'u1', fullName: 'Cashier One', username: 'c1' };
const bill = {
  id: 'b1', billNumber: 'BILL-1', Patient: { surname: 'Doe', otherNames: 'Ama', folderNumber: 'F1' },
  CounterClient: null, BillLineItem: [],
};
const labLine = {
  id: 'l1', description: 'Full blood count', quantity: 1, lineTotal: 100, patientPayableAmount: 100,
  serviceType: 'lab', serviceCatalog: { serviceCategory: 'lab', subType: 'haematology', StockItem: null }, wardChargeRecord: null,
};
const payment = (over: Record<string, unknown> = {}) => ({
  id: 'p1', transactionDate: new Date('2026-11-30T09:00:00Z'), amount: 100, paymentMethod: 'cash', reference: 'R1',
  notes: null, isVoided: false, voidedAt: null, voidReason: null, User: cashier, Bill: bill,
  allocations: [{ amount: 100, billLineItem: labLine }], ...over,
});

const run = (payments: any[], refunds: any[] = []) => {
  const service = new BillingService({} as any);
  (service as any).repository = {
    findCollections: vi.fn().mockResolvedValue(payments),
    findRefunds: vi.fn().mockResolvedValue(refunds),
    findPremierClaimPatientCollections: vi.fn().mockResolvedValue([]),
  };
  return service.getCollections(new Date('2026-11-30T00:00:00Z'), new Date('2026-11-30T23:59:59Z'));
};

describe('collections report reversals', () => {
  it('leaves a voided payment out of the money once, not twice', async () => {
    const report = await run([
      payment(),
      payment({ id: 'p2', reference: 'R2', amount: 40, isVoided: true, allocations: [{ amount: 40, billLineItem: labLine }] }),
    ]);
    expect(report.totalAmount).toBe(100);
    expect(report.totalReversals).toBe(0);
    expect(report.netCollected).toBe(100);
    expect(report.cashAtHand).toBe(100);
    expect(report.cashiers[0]).toMatchObject({ receipts: 1, collections: 100, reversals: 0, balance: 100, cashAtHand: 100 });
    expect(report.groups.flatMap((g) => g.lines)).toEqual([expect.objectContaining({ collections: 100, reversals: 0, balance: 100 })]);
    expect(report.voids.map((v) => v.id)).toEqual(['p2']);
    expect(report).toMatchObject({ voidCount: 1, totalVoided: 40 });
  });

  it('subtracts a refund once and keeps the original receipt', async () => {
    const report = await run([payment()], [{
      id: 'f1', refundedAt: new Date('2026-11-30T10:00:00Z'), amount: 30, refundMethod: 'cash', refundNumber: 'RF1',
      reason: 'Test not done', processedBy: cashier, payment: { allocations: [{ amount: 100, billLineItem: labLine }] }, bill,
    }]);
    expect(report).toMatchObject({ totalAmount: 100, totalReversals: 30, netCollected: 70, cashAtHand: 70, voidCount: 0 });
    expect(report.groups.flatMap((g) => g.lines)).toEqual([expect.objectContaining({ collections: 100, reversals: 30, balance: 70 })]);
  });

  it('loads refunded items with what is needed to place them on the same breakdown line', async () => {
    const findMany = (calls: any[]) => async (args: any) => { calls.push(args); return []; };
    const paymentCalls: any[] = [];
    const refundCalls: any[] = [];
    const repository = new BillingRepository({
      payment: { findMany: findMany(paymentCalls) }, refund: { findMany: findMany(refundCalls) },
    } as any);
    await repository.findCollections(new Date(), new Date());
    await repository.findRefunds(new Date(), new Date());
    expect(refundCalls[0].include.payment.include.allocations).toEqual(paymentCalls[0].include.allocations);
  });
});
