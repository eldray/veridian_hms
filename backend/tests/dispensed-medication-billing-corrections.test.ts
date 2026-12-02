import { describe, expect, it, vi } from 'vitest';
import { EncounterRepository } from '../src/modules/encounter/EncounterRepository';

// The refund path requests the next refund number from the application-wide
// counter singleton. Isolate that dependency in this repository unit test.
vi.mock('../src/services/CounterService', () => ({
  getCounterService: () => ({ nextRefundNumber: () => 'RFD-TEST-0001' }),
}));

describe('dispensed medication billing corrections', () => {
  it('adds an increased quantity to the original bill and reopens the outstanding balance', async () => {
    const line = {
      id: 'line-1', billId: 'bill-1', quantity: 2, lineTotal: 20, vatAmount: 0,
      patientPayableAmount: 20, insuranceCoveredAmount: 0, discount: 0,
      pricingBasis: 'cash',
      bill: {
        id: 'bill-1', attendanceId: 'attendance-1', paidAmount: 20, balance: 0,
        patientPayable: 20, waiverAmount: 0, status: 'paid',
      },
    };
    const updatedLine = { ...line, quantity: 3, lineTotal: 30, patientPayableAmount: 30 };
    const billUpdate = vi.fn().mockResolvedValue({
      ...line.bill, subtotal: 30, taxAmount: 0, totalAmount: 30,
      insuranceCovered: 0, patientPayable: 30, paidAmount: 20, balance: 10, status: 'partial',
    });
    const tx: any = {
      billLineItem: {
        findFirst: vi.fn().mockResolvedValue(line),
        update: vi.fn().mockResolvedValue(updatedLine),
        findMany: vi.fn().mockResolvedValue([updatedLine]),
      },
      payment: { findMany: vi.fn() },
      refund: { create: vi.fn() },
      bill: {
        update: billUpdate,
        aggregate: vi.fn().mockResolvedValue({ _sum: { totalAmount: 30, paidAmount: 20, balance: 10 } }),
      },
      attendance: { update: vi.fn() },
    };
    const repository = new EncounterRepository({} as any);

    const result = await (repository as any).adjustDispensedMedicationBill(
      tx, 'attendance-1', 'medication-1', 2, 3, 'admin-1', 'Quantity increased',
    );

    expect(tx.billLineItem.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'line-1' },
      data: expect.objectContaining({ quantity: 3, lineTotal: 30, patientPayableAmount: 30 }),
    }));
    expect(billUpdate).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'bill-1' },
      data: expect.objectContaining({ patientPayable: 30, paidAmount: 20, balance: 10, status: 'partial' }),
    }));
    expect(tx.refund.create).not.toHaveBeenCalled();
    expect(result).toEqual({ amountAdded: 10, refundAmount: 0, outstandingAdded: 10 });
  });

  it('records a refund against the payment allocated to the reduced medication line', async () => {
    const line = {
      id: 'line-1', billId: 'bill-1', quantity: 4, lineTotal: 40, vatAmount: 0,
      patientPayableAmount: 40, insuranceCoveredAmount: 0, discount: 0,
      pricingBasis: 'cash',
      bill: {
        id: 'bill-1', attendanceId: 'attendance-1', paidAmount: 40, balance: 0,
        patientPayable: 40, waiverAmount: 0, status: 'paid',
      },
    };
    const updatedLine = { ...line, quantity: 2, lineTotal: 20, patientPayableAmount: 20 };
    const payment = {
      id: 'payment-1', amount: 40, paymentMethod: 'cash', reference: 'RCPT-1',
      refunds: [], allocations: [{ amount: 40 }],
    };
    const refundCreate = vi.fn().mockResolvedValue({
      id: 'refund-1', refundNumber: 'RF-1', billId: 'bill-1',
      paymentId: 'payment-1', amount: 20, refundMethod: 'cash', processedById: 'admin-1',
    });
    const billUpdate = vi.fn().mockResolvedValue({
      ...line.bill, subtotal: 20, taxAmount: 0, totalAmount: 20,
      insuranceCovered: 0, patientPayable: 20, paidAmount: 20, balance: 0, status: 'paid',
    });
    const tx: any = {
      billLineItem: {
        findFirst: vi.fn().mockResolvedValue(line),
        update: vi.fn().mockResolvedValue(updatedLine),
        findMany: vi.fn().mockResolvedValue([updatedLine]),
      },
      payment: { findMany: vi.fn().mockResolvedValue([payment]) },
      refund: { create: refundCreate },
      bill: {
        update: billUpdate,
        aggregate: vi.fn().mockResolvedValue({ _sum: { totalAmount: 20, paidAmount: 20, balance: 0 } }),
      },
      attendance: { update: vi.fn() },
    };
    const repository = new EncounterRepository({} as any);

    const result = await (repository as any).adjustDispensedMedicationBill(
      tx, 'attendance-1', 'medication-1', 4, 2, 'admin-1', 'One pack returned unopened',
    );

    expect(refundCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        billId: 'bill-1', paymentId: 'payment-1', amount: 20,
        refundMethod: 'cash', reason: 'One pack returned unopened', processedById: 'admin-1',
      }),
    }));
    expect(billUpdate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ paidAmount: 20, balance: 0, status: 'paid' }),
    }));
    expect(result).toEqual({ amountAdded: 0, refundAmount: 20, outstandingAdded: 0 });
  });

  it('refuses a reduction that would over-refund an unallocated payment', async () => {
    const line = {
      id: 'line-1', billId: 'bill-1', quantity: 4, lineTotal: 40, vatAmount: 0,
      patientPayableAmount: 40, insuranceCoveredAmount: 0, discount: 0,
      pricingBasis: 'cash',
      bill: {
        id: 'bill-1', attendanceId: 'attendance-1', paidAmount: 40, balance: 0,
        patientPayable: 40, waiverAmount: 0, status: 'paid',
      },
    };
    const updatedLine = { ...line, quantity: 2, lineTotal: 20, patientPayableAmount: 20 };
    const tx: any = {
      billLineItem: {
        findFirst: vi.fn().mockResolvedValue(line),
        update: vi.fn().mockResolvedValue(updatedLine),
        findMany: vi.fn().mockResolvedValue([updatedLine]),
      },
      payment: { findMany: vi.fn().mockResolvedValue([]) },
      refund: { create: vi.fn() },
      bill: { update: vi.fn() },
    };
    const repository = new EncounterRepository({} as any);

    await expect((repository as any).adjustDispensedMedicationBill(
      tx, 'attendance-1', 'medication-1', 4, 2, 'admin-1', 'Returned',
    )).rejects.toThrow(/not allocated to its bill line/i);
    expect(tx.refund.create).not.toHaveBeenCalled();
    expect(tx.bill.update).not.toHaveBeenCalled();
  });
});
