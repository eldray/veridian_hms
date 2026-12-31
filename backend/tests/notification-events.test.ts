import { describe, it, expect, vi } from 'vitest';
import { NotificationService } from '../src/modules/notification/NotificationService';

describe('NotificationService event generators', () => {
  it('appointment reminders only notify staff (patients are not users) and carry a destination', async () => {
    const createMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma: any = {
      appointment: {
        findMany: vi.fn().mockResolvedValue([{
          id: 'a1', patientId: 'patient-1', clinicianId: 'user-1', scheduledAt: new Date(),
          patient: { surname: 'Mensah', otherNames: 'Ama' }, clinician: { fullName: 'Dr X' }, department: { name: 'OPD' },
        }]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      notification: { createMany },
    };
    const sent = await new NotificationService(prisma).sendAppointmentReminders();
    expect(sent).toBe(1);
    const rows = createMany.mock.calls[0][0].data;
    expect(rows.map((r: any) => r.userId)).toEqual(['user-1']);
    expect(rows[0].actionType).toBe('appointment');
  });

  it('does not notify twice for a corrected lab result', async () => {
    const createMany = vi.fn();
    const prisma: any = {
      labTest: { findUnique: vi.fn().mockResolvedValue({ id: 'l1', createdById: 'u1', ServiceCatalog: { name: 'FBC' }, Attendance: { Patient: { surname: 'A', otherNames: 'B' } } }) },
      notification: { findFirst: vi.fn().mockResolvedValue({ id: 'n1' }), createMany },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    };
    await new NotificationService(prisma).sendLabResultNotifications('l1');
    expect(createMany).not.toHaveBeenCalled();
  });
});
