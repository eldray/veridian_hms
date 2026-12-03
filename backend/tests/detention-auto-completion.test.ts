import { describe, expect, it, vi } from 'vitest';
import { runDetentionAutoCompletionJob } from '../src/cron/detentionAutoCompletionCron';

describe('24-hour detention auto-completion', () => {
  it('does not look up an automation actor when no detention has expired', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const findFirst = vi.fn();
    const prisma: any = { admission: { findMany }, user: { findFirst } };

    const now = new Date('2026-12-03T12:00:00.000Z');
    const result = await runDetentionAutoCompletionJob(prisma, now);

    expect(result).toEqual({ completed: 0, skipped: 0, errors: [] });
    expect(findMany).toHaveBeenCalledWith({
      where: {
        status: 'active',
        dischargeDate: null,
        admissionType: 'detention_observation',
        admissionDate: { lte: new Date('2026-12-02T12:00:00.000Z') },
        attendance: { is: { status: 'admitted' } },
      },
      select: { id: true, admissionNumber: true, admissionDate: true },
      orderBy: [{ admissionDate: 'asc' }, { id: 'asc' }],
    });
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('completes an expired detention and releases its bed in the same transaction', async () => {
    const now = new Date('2026-12-03T12:00:00.000Z');
    const admission = {
      id: 'admission-1',
      status: 'active',
      dischargeDate: null,
      admissionType: 'detention_observation',
      admissionDate: new Date('2026-12-02T11:59:00.000Z'),
      dailyNotes: [{ noteType: 'detention_observation', notes: 'Chest pain observation' }],
      attendance: { id: 'attendance-1', status: 'admitted', bedId: 'bed-1' },
    };
    const tx: any = {
      admission: {
        findUnique: vi.fn().mockResolvedValue(admission),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      attendance: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      bed: {
        findUnique: vi.fn().mockResolvedValue({ id: 'bed-1', wardId: 'ward-1', isOccupied: true }),
        update: vi.fn().mockResolvedValue({}),
      },
      ward: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma: any = {
      admission: {
        findMany: vi.fn().mockResolvedValue([{ id: 'admission-1', admissionNumber: 'ADM-1', admissionDate: admission.admissionDate }]),
      },
      user: { findFirst: vi.fn().mockResolvedValue({ id: 'admin-1' }) },
      $transaction: vi.fn(async (callback: (client: any) => Promise<any>) => callback(tx)),
    };

    const result = await runDetentionAutoCompletionJob(prisma, now);

    expect(result.completed).toBe(1);
    expect(result.skipped).toBe(0);
    expect(result.errors).toEqual([]);
    expect(tx.attendance.updateMany).toHaveBeenCalledWith({
      where: { id: 'attendance-1', status: 'admitted' },
      data: { status: 'completed', bedId: null, autoClosedAt: now, updatedById: 'admin-1' },
    });
    expect(tx.admission.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'admission-1', admissionType: 'detention_observation' }),
      data: expect.objectContaining({ dischargeDate: now }),
    }));
    expect(tx.bed.update).toHaveBeenCalledWith({ where: { id: 'bed-1' }, data: { isOccupied: false } });
    expect(tx.ward.updateMany).toHaveBeenCalledWith({
      where: { id: 'ward-1', occupiedBeds: { gt: 0 } },
      data: { occupiedBeds: { decrement: 1 } },
    });
  });

  it('leaves an observation alone if it has already been converted or closed', async () => {
    const now = new Date('2026-12-03T12:00:00.000Z');
    const tx: any = {
      admission: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'admission-1',
          status: 'active',
          dischargeDate: null,
          admissionType: 'emergency',
          admissionDate: new Date('2026-12-02T10:00:00.000Z'),
          dailyNotes: [],
          attendance: { id: 'attendance-1', status: 'admitted', bedId: 'bed-1' },
        }),
      },
    };
    const prisma: any = {
      admission: { findMany: vi.fn().mockResolvedValue([{ id: 'admission-1', admissionNumber: 'ADM-1', admissionDate: new Date('2026-12-02T10:00:00.000Z') }]) },
      user: { findFirst: vi.fn().mockResolvedValue({ id: 'admin-1' }) },
      $transaction: vi.fn(async (callback: (client: any) => Promise<any>) => callback(tx)),
    };

    const result = await runDetentionAutoCompletionJob(prisma, now);

    expect(result.skipped).toBe(1);
    expect(tx.admission.findUnique).toHaveBeenCalled();
  });
});
