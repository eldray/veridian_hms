import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/modules/encounter/clinicalAudit', () => ({
  appendClinicalRecordAudit: vi.fn().mockResolvedValue(undefined),
}));

import { EncounterRepository } from '../src/modules/encounter/EncounterRepository';

const buildRepository = (options: {
  role: string;
  attendanceType?: string;
  existingConsultation?: boolean;
} = { role: 'doctor' }) => {
  const renderedCreate = vi.fn().mockResolvedValue({
    id: 'rendered-consultation-1',
    attendanceId: 'attendance-1',
    serviceItemId: 'catalog-consultation-1',
    quantity: 1,
    performedById: 'actor-1',
  });
  const renderedFind = vi.fn().mockResolvedValue(
    options.existingConsultation ? { id: 'rendered-existing-1' } : null,
  );
  const serviceCatalogFind = vi.fn().mockResolvedValue({
    id: 'catalog-consultation-1',
    name: 'General Consultation',
    code: 'CONS-GEN',
  });
  const attendanceUpdate = vi.fn().mockResolvedValue({ id: 'attendance-1' });
  const tx: any = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    attendance: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'attendance-1',
        finalizedAt: null,
        attendanceType: options.attendanceType || 'general_consultation',
      }),
      update: attendanceUpdate,
    },
    user: { findUnique: vi.fn().mockResolvedValue({ role: options.role }) },
    serviceRendered: { findFirst: renderedFind, create: renderedCreate },
    serviceCatalog: { findFirst: serviceCatalogFind },
  };
  const prisma: any = {
    $transaction: vi.fn(async (callback: (transaction: any) => Promise<unknown>) => callback(tx)),
  };
  const repository = new EncounterRepository(prisma);
  vi.spyOn(repository as any, 'requireActorId').mockResolvedValue('actor-1');

  return {
    repository,
    tx,
    renderedCreate,
    renderedFind,
    serviceCatalogFind,
    attendanceUpdate,
  };
};

describe('consultation fee recording', () => {
  it('does not charge when only the attendance presenting complaint is saved', async () => {
    const { repository, renderedFind, renderedCreate, attendanceUpdate } = buildRepository({ role: 'doctor' });

    await repository.updateEncounter('attendance-1', { complaints: 'Headache' } as any, 'actor-1');

    expect(renderedFind).not.toHaveBeenCalled();
    expect(renderedCreate).not.toHaveBeenCalled();
    expect(attendanceUpdate).toHaveBeenCalledOnce();
  });

  it('records one general consultation fee when a doctor first saves clinical documentation', async () => {
    const { repository, renderedFind, renderedCreate, serviceCatalogFind } = buildRepository({ role: 'doctor' });

    await repository.updateEncounter('attendance-1', { assessment: 'Likely tension-type headache' } as any, 'actor-1');

    expect(renderedFind).toHaveBeenCalledWith({
      where: { attendanceId: 'attendance-1', ServiceCatalog: { serviceType: 'consultation' } },
      select: { id: true },
    });
    expect(serviceCatalogFind).toHaveBeenCalledWith({
      where: { isActive: true, serviceType: 'consultation', subType: 'general' },
      orderBy: [{ code: 'asc' }],
      select: { id: true, name: true, code: true },
    });
    expect(renderedCreate).toHaveBeenCalledOnce();
    expect(renderedCreate.mock.calls[0][0].data).toMatchObject({
      attendanceId: 'attendance-1',
      serviceItemId: 'catalog-consultation-1',
      quantity: 1,
      performedById: 'actor-1',
    });
  });

  it('does not charge when a nurse updates clinical fields', async () => {
    const { repository, renderedFind, renderedCreate, serviceCatalogFind } = buildRepository({ role: 'nurse' });

    await repository.updateEncounter('attendance-1', { assessment: 'Nursing observation' } as any, 'actor-1');

    expect(renderedFind).not.toHaveBeenCalled();
    expect(serviceCatalogFind).not.toHaveBeenCalled();
    expect(renderedCreate).not.toHaveBeenCalled();
  });

  it('allows a midwife to record an antenatal consultation fee', async () => {
    const { repository, renderedCreate, serviceCatalogFind } = buildRepository({
      role: 'midwife',
      attendanceType: 'antenatal',
    });

    await repository.updateEncounter('attendance-1', { clinicalNotes: 'Antenatal assessment completed.' } as any, 'actor-1');

    expect(serviceCatalogFind).toHaveBeenCalledWith(expect.objectContaining({
      where: { isActive: true, serviceType: 'consultation', subType: 'general' },
    }));
    expect(renderedCreate).toHaveBeenCalledOnce();
  });

  it('does not create a duplicate consultation service on later clinical saves', async () => {
    const { repository, renderedFind, renderedCreate, serviceCatalogFind } = buildRepository({
      role: 'doctor',
      existingConsultation: true,
    });

    await repository.updateEncounter('attendance-1', { assessment: 'Updated assessment' } as any, 'actor-1');

    expect(renderedFind).toHaveBeenCalledOnce();
    expect(serviceCatalogFind).not.toHaveBeenCalled();
    expect(renderedCreate).not.toHaveBeenCalled();
  });
});
