import { describe, expect, it, vi } from 'vitest';
import { EncounterRepository } from '../src/modules/encounter/EncounterRepository';

const dispensedMedication = {
  id: 'medication-1',
  attendanceId: 'attendance-1',
  stockItemId: 'stock-1',
  quantity: 2,
  dispensedQuantity: 2,
  dispensedAt: new Date('2026-11-30T09:00:00.000Z'),
  dispensedById: 'pharmacist-1',
};

const originalSale = {
  id: 'sale-1',
  medicationId: 'medication-1',
  stockItemId: 'stock-1',
  transactionType: 'sale',
  quantity: 2,
  departmentId: 'pharmacy-1',
  reference: 'Encounter attendance-1',
  performedBy: 'pharmacist-1',
  transactionDate: new Date('2026-11-30T09:00:00.000Z'),
  batchAllocations: [{
    batchId: 'batch-1',
    batchNumber: 'BATCH-001',
    quantity: 2,
    expiryDate: new Date('2027-12-31T00:00:00.000Z'),
    costPrice: '1.25',
  }],
};

describe('dispensed medication stock corrections', () => {
  it('requires confirmation and a reason before reducing dispensed quantity', async () => {
    const tx: any = {
      stockTransaction: { findMany: vi.fn().mockResolvedValue([originalSale]) },
    };
    const repository = new EncounterRepository({} as any);

    await expect((repository as any).correctDispensedMedicationStock(
      tx, dispensedMedication, 1, 'pharmacist-1', false, '',
    )).rejects.toThrow(/physical medicine has been returned unopened/i);

    expect(tx.stockTransaction.findMany).toHaveBeenCalled();
    expect(tx.stockTransaction.create).toBeUndefined();
  });

  it('restores the exact original batch, department balance and hospital aggregate', async () => {
    const stockBatchUpdate = vi.fn().mockResolvedValue({ count: 1 });
    const departmentUpsert = vi.fn().mockResolvedValue({ quantity: 1 });
    const stockItemUpdate = vi.fn().mockResolvedValue({ currentStock: 11 });
    const stockTransactionCreate = vi.fn().mockResolvedValue({ id: 'return-1' });
    const tx: any = {
      stockTransaction: {
        findMany: vi.fn().mockResolvedValue([originalSale]),
        create: stockTransactionCreate,
      },
      stockBatch: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'batch-1', isActive: true, expiryDate: new Date('2027-12-31T00:00:00.000Z'),
        }),
        updateMany: stockBatchUpdate,
      },
      stockItemDepartmentBalance: { upsert: departmentUpsert },
      stockItem: { update: stockItemUpdate },
    };
    const repository = new EncounterRepository({} as any);

    await (repository as any).correctDispensedMedicationStock(
      tx, dispensedMedication, 1, 'pharmacist-1', true, 'Patient returned one unopened pack',
    );

    expect(stockBatchUpdate).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'batch-1', stockItemId: 'stock-1', departmentId: 'pharmacy-1' }),
      data: { quantity: { increment: 1 } },
    }));
    expect(departmentUpsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { stockItemId_locationKey: { stockItemId: 'stock-1', locationKey: 'pharmacy-1' } },
      update: { quantity: { increment: 1 } },
    }));
    expect(stockItemUpdate).toHaveBeenCalledWith({
      where: { id: 'stock-1' }, data: { currentStock: { increment: 1 } },
    });
    expect(stockTransactionCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        stockItemId: 'stock-1',
        medicationId: 'medication-1',
        transactionType: 'adjustment',
        quantity: 1,
        adjustmentDirection: 'in',
        batchAllocations: [expect.objectContaining({ batchId: 'batch-1', quantity: 1 })],
      }),
    }));
  });

  it('does not restore an expired batch into usable stock', async () => {
    const stockBatchUpdate = vi.fn();
    const tx: any = {
      stockTransaction: { findMany: vi.fn().mockResolvedValue([originalSale]) },
      stockBatch: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'batch-1', isActive: true, expiryDate: new Date('2020-01-01T00:00:00.000Z'),
        }),
        updateMany: stockBatchUpdate,
      },
    };
    const repository = new EncounterRepository({} as any);

    await expect((repository as any).correctDispensedMedicationStock(
      tx, dispensedMedication, 1, 'pharmacist-1', true, 'Returned',
    )).rejects.toThrow(/expired and cannot be returned/i);
    expect(stockBatchUpdate).not.toHaveBeenCalled();
  });
});
