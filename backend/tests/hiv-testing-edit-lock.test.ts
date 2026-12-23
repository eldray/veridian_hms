import { describe, expect, it, vi } from 'vitest';
import { HIVTestingController } from '../src/modules/hivTesting/HIVTestingController';

vi.mock('../src/services/auditChain', () => ({ appendAuditLogWithinTransaction: vi.fn(async () => undefined) }));

const res = () => {
  const r: any = { statusCode: 200, body: undefined };
  r.status = (c: number) => { r.statusCode = c; return r; };
  r.json = (b: any) => { r.body = b; return r; };
  return r;
};
const valid = { entryPoint: 'OPD', consentGiven: true, testingStatus: 'counselling', result: 'pending' };

function build(attendanceStatus: string | null) {
  const prisma: any = {
    hIVTestingRecord: {
      findUnique: vi.fn(async () => ({ id: 'r1', Attendance: attendanceStatus ? { status: attendanceStatus } : null })),
      update: vi.fn(async () => ({ id: 'r1' })),
      delete: vi.fn(async () => ({ id: 'r1' })),
    },
  };
  prisma.$transaction = async (fn: any) => fn(prisma);
  return { prisma, controller: new HIVTestingController(prisma) };
}
const call = async (handler: any, req: any) => { const r = res(); await handler(req, r, vi.fn()); return r; };

describe('HTS records are editable and deletable only while the attendance is open', () => {
  it.each(['pending', 'in_progress', 'admitted'])('allows edit and delete while the attendance is %s', async (status) => {
    const { prisma, controller } = build(status);
    const u = await call(controller.update, { params: { id: 'r1' }, body: valid, user: { id: 'u1' } });
    expect(u.statusCode).toBe(200);
    expect(prisma.hIVTestingRecord.update).toHaveBeenCalled();
    const d = await call(controller.remove, { params: { id: 'r1' }, user: { id: 'u1' } });
    expect(d.statusCode).toBe(200);
    expect(prisma.hIVTestingRecord.delete).toHaveBeenCalled();
  });

  it.each(['completed', 'discharged', 'referred', 'cancelled', null])('locks edit and delete when the attendance is %s', async (status) => {
    const { prisma, controller } = build(status as any);
    const u = await call(controller.update, { params: { id: 'r1' }, body: valid, user: { id: 'u1' } });
    expect(u.statusCode).toBe(409);
    const d = await call(controller.remove, { params: { id: 'r1' }, user: { id: 'u1' } });
    expect(d.statusCode).toBe(409);
    expect(prisma.hIVTestingRecord.update).not.toHaveBeenCalled();
    expect(prisma.hIVTestingRecord.delete).not.toHaveBeenCalled();
  });

  it('still enforces the clinical rules on edit', async () => {
    const { controller } = build('pending');
    const r = await call(controller.update, { params: { id: 'r1' }, body: { ...valid, testingStatus: 'completed', result: 'pending', testingConsentGiven: true }, user: { id: 'u1' } });
    expect(r.statusCode).toBe(400);
  });
});
