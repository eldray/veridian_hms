import { describe, expect, it, vi } from 'vitest';
import { PatientRepository } from '../src/modules/patient/PatientRepository';

// The Patients screen shows each patient's last visit, visit status and balance from the list
// response. The list used to send no visits at all, so every patient read "Never".
describe('patient list carries recent visits and the outstanding balance', () => {
  const build = (patients: any[], sums: any[]) => {
    const findMany = vi.fn().mockResolvedValue(patients);
    const groupBy = vi.fn().mockResolvedValue(sums);
    const prisma: any = {
      patient: { findMany, count: vi.fn().mockResolvedValue(patients.length) },
      attendance: { groupBy },
    };
    return { repository: new PatientRepository(prisma), findMany, groupBy };
  };

  it('asks for the latest visits with each patient', async () => {
    const { repository, findMany } = build([], []);
    await repository.search({ page: 1, limit: 20 } as any);
    const include = findMany.mock.calls[0][0].include;
    expect(include.Attendance).toMatchObject({ orderBy: { dateTime: 'desc' }, take: 5 });
    expect(Object.keys(include.Attendance.select)).toEqual(
      expect.arrayContaining(['dateTime', 'status', 'attendanceType', 'totalBill', 'paidAmount']),
    );
  });

  it('totals the balance over every visit in one grouped query for the page', async () => {
    const { repository, groupBy } = build(
      [{ id: 'p1', Attendance: [{ id: 'a1' }] }, { id: 'p2', Attendance: [] }],
      [{ patientId: 'p1', _sum: { totalBill: 150, paidAmount: 100 } }],
    );
    const result: any = await repository.search({ page: 1, limit: 20 } as any);
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(groupBy.mock.calls[0][0].where).toEqual({ patientId: { in: ['p1', 'p2'] } });
    expect(result.data.find((p: any) => p.id === 'p1').outstandingBalance).toBe(50);
    expect(result.data.find((p: any) => p.id === 'p2').outstandingBalance).toBe(0); // no visits, nothing owed
  });

  it('does not run the balance query for an empty page', async () => {
    const { repository, groupBy } = build([], []);
    await repository.search({ page: 1, limit: 20 } as any);
    expect(groupBy).not.toHaveBeenCalled();
  });
});
