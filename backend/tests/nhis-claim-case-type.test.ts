import { describe, expect, it, vi } from 'vitest';
import { InsuranceClaimService } from '../src/modules/insuranceClaim/InsuranceClaimService';

/**
 * The claim must describe the encounter it came from. The demo used to file an outpatient claim that
 * carried a theatre G-DRG, an admitted pregnancy priced as a routine antenatal visit, and a day-case
 * tonsillectomy billed as detention for observation - all three are states the payer bounces, and the
 * claim form shows them as a visit type that contradicts its own codes.
 */
vi.mock('../src/services/CounterService', () => ({
  getCounterService: () => ({ nextNHISClaimNumber: () => 'NHIS-1001' }),
}));

const serviceDate = new Date('2026-10-24T10:00:00.000Z');

const tariff = (code: string, extra: Record<string, unknown> = {}) => ({
  id: `t-${code}`,
  gdrgCode: code,
  mdc: code.slice(0, 4),
  nhiaTariff: 100,
  minAgeYears: null,
  maxAgeYears: null,
  applicableLevels: null,
  isZoomCode: code.startsWith('ZOOM'),
  isAntenatal: code === 'OPDC02A',
  isActive: true,
  effectiveFrom: new Date('2026-01-01'),
  effectiveTo: null,
  ...extra,
});

type EncounterInput = {
  attendanceType: string;
  encounterCategory: string;
  admission?: { admissionType: string; admissionDate: Date; dischargeDate: Date } | null;
  diagnosisTariffs?: Array<{ tariff: ReturnType<typeof tariff>; isPrimary: boolean }>;
  procedureTariffs?: Array<{ tariff: ReturnType<typeof tariff>; isPrimary: boolean }>;
  /** Another of this patient's stays the claim's service date falls inside. */
  otherStay?: { admissionNumber: string; admissionDate: Date; dischargeDate: Date | null } | null;
  nhisNumber?: string | null;
  nhisCCC?: string | null;
  attendanceStatus?: string;
  referral?: { referralType: string; referredToFacility: string } | null;
  familyPlanningServices?: Array<{ method: string; serviceDate?: Date }>;
  dateOfBirth?: Date;
  procedureCode?: string;
  zoomTariffs?: Array<ReturnType<typeof tariff>>;
  medications?: any[];
  labTests?: any[];
  scans?: any[];
  diagnoses?: any[];
  procedures?: any[];
  serviceRendered?: any[];
};

/** Runs generateNHISClaim against one encounter and returns the claim row it would write. */
function generate(input: EncounterInput) {
  const {
    attendanceType,
    encounterCategory,
    admission = null,
    diagnosisTariffs = [],
    procedureTariffs = [],
    otherStay = null,
    nhisNumber = '12345678',
    nhisCCC = '12345',
    attendanceStatus,
    referral = null,
    familyPlanningServices = [],
    dateOfBirth = new Date('1985-04-02'),
    procedureCode = 'ORTH05A',
    zoomTariffs = [],
    medications = [],
    labTests = [],
    scans = [],
    diagnoses,
    procedures,
    serviceRendered = [],
  } = input;

  const attendance = {
    id: 'attendance-1',
    attendanceNumber: 'ATT-1',
    patientId: 'patient-1',
    insuranceProviderId: 'nhis-1',
    nhisCCC,
    attendanceType,
    encounterCategory,
    dateTime: serviceDate,
    status: attendanceStatus ?? (admission ? 'discharged' : 'completed'),
    Patient: { id: 'patient-1', nhisNumber, dateOfBirth, surname: 'Mensah', otherNames: 'Kofi' },
    InsuranceProvider: { id: 'nhis-1', type: 'nhis', name: 'NHIS' },
    User_Attendance_providerIdToUser: { fullName: 'Dr Test', licenseNumber: 'LIC-001' },
    Bill: { id: 'bill-1' },
    Admission: admission ? { ...admission, dischargeStatus: attendanceStatus === 'referred' ? 'transfer' : 'discharged' } : null,
    referral,
    familyPlanningServices,
    AttendanceDiagnosis: diagnoses ?? [{ id: 'dx-1', diagnosisId: 'diag-1', diagnosisType: 'primary', date: serviceDate, Diagnosis: { icdCode: 'B54', name: 'Malaria' } }],
    ServiceRendered: serviceRendered,
    Medication: medications,
    LabTest: labTests,
    Scan: scans,
    Procedure: procedures ?? [{ id: 'proc-1', serviceCatalogId: 'service-proc-1', performedAt: serviceDate, ProcedureTemplate: { procedureCode, name: procedureCode }, ServiceCatalog: { id: 'service-proc-1', code: 'PROC-' + procedureCode, nhisServiceCode: procedureCode, name: procedureCode } }],
  };

  const tx: any = {
    insuranceClaim: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn(async ({ data }: any) => ({ ...data, id: 'claim-new' })),
    },
    attendance: { findUnique: vi.fn().mockResolvedValue(attendance) },
    hospital: { findFirst: vi.fn().mockResolvedValue({ nhisFacilityType: 'Secondary' }) },
    gDRGTariffDiagnosis: { findMany: vi.fn().mockResolvedValue(diagnosisTariffs.map((link) => ({ diagnosisId: "diag-1", gdrgTariff: link.tariff, isPrimary: link.isPrimary }))) },
    gDRGTariffProcedure: { findMany: vi.fn().mockResolvedValue(procedureTariffs.map((link) => ({ procedureId: "service-proc-1", gdrgTariff: link.tariff, isPrimary: link.isPrimary }))) },
    gDRGTariff: { findMany: vi.fn(async ({ where }: any) => zoomTariffs.filter((row) => where.gdrgCode.in.includes(row.gdrgCode))) },
    attendanceDiagnosis: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(attendance.AttendanceDiagnosis.length) },
    admission: { findFirst: vi.fn().mockResolvedValue(otherStay) },
    stockItemPayerRule: { findUnique: vi.fn().mockResolvedValue({ isCovered: true, authorizationRequired: false, prescribingLevel: 'A', effectiveFrom: new Date('2025-01-01'), effectiveTo: null, tariffPrice: 5, copaymentMode: 'none', copaymentAmount: null, copaymentPercentage: null }) },
    serviceCatalog: { findUnique: vi.fn().mockResolvedValue({ pricing: [{ cashPrice: 6, nhisPrice: 5 }] }) },
    preAuthorisationRequest: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const prisma: any = { $transaction: vi.fn(async (callback: any) => callback(tx)) };

  const service = new InsuranceClaimService(prisma);
  return { service, tx, run: () => service.generateNHISClaim('attendance-1', 'user-1') };
}

const lines = (claim: any) => claim.items.create;
const gdrgLine = (claim: any) => lines(claim).find((item: any) => item.itemCategory === 'gdrg');
const procedureLine = (claim: any, code?: string) => lines(claim).find((item: any) => item.itemCategory === 'procedure' && (!code || item.code === code));

/** A draft as the claim table holds it, with the lines the desk saved onto it. */
const draft = (items: any[], overrides: Record<string, unknown> = {}) => ({
  id: 'claim-1',
  claimNumber: 'NHIS-1001',
  status: 'draft',
  insuranceProviderId: 'nhis-1',
  patientId: 'patient-1',
  attendanceId: 'attendance-1',
  totalClaimAmount: 128.7,
  createdAt: serviceDate,
  InsuranceProvider: { type: 'nhis' },
  typeOfService: 'OPD',
  mdcCode: 'OPDC',
  serviceOutcome: 'DISC',
  principalGDRG: 'OPDC06A',
  datesOfService: ['2026-10-24'],
  Attendance: { dateTime: serviceDate, Admission: null },
  items,
  ...overrides,
});

/** `otherStay` is an admission of the same patient the claim's dates fall inside. */
function setupFinalize(claim: any, otherStay: any = null) {
  const prisma: any = {
    insuranceClaim: {
      findUnique: vi.fn().mockResolvedValue(claim),
      update: vi.fn(async ({ data }: any) => ({ ...claim, ...data })),
    },
    insuranceClaimItem: { update: vi.fn().mockResolvedValue({}) },
    gDRGTariff: { findFirst: vi.fn().mockResolvedValue({ id: 't-OPDC06A', nhiaTariff: 28.7 }) },
    admission: { findFirst: vi.fn().mockResolvedValue(otherStay) },
  };
  prisma.$transaction = vi.fn(async (operations: any[]) => Promise.all(operations));
  return { service: new InsuranceClaimService(prisma), prisma };
}

describe('NHIS claim generation follows the case the encounter is', () => {
  it('refuses to create a claim when the patient has no valid NHIS membership number', async () => {
    const { tx, run } = generate({
      attendanceType: 'general_consultation',
      encounterCategory: 'opd',
      nhisNumber: '',
      diagnosisTariffs: [{ tariff: tariff('OPDC06A'), isPrimary: true }],
    });

    await expect(run()).rejects.toThrow(/no valid 8-digit NHIS number or 10-digit HIN/);
    expect(tx.insuranceClaim.create).not.toHaveBeenCalled();
  });

  it('refuses to create a claim when the attendance CCC is not exactly five digits', async () => {
    const { tx, run } = generate({
      attendanceType: 'general_consultation',
      encounterCategory: 'opd',
      nhisCCC: '1234',
      diagnosisTariffs: [{ tariff: tariff('OPDC06A'), isPrimary: true }],
    });

    await expect(run()).rejects.toThrow(/valid five-digit Claim Check Code/);
    expect(tx.insuranceClaim.create).not.toHaveBeenCalled();
  });

  it('generates medicine claim lines from the quantity actually dispensed', async () => {
    const medicine = {
      id: 'med-1', name: 'Amoxicillin 500mg', status: 'dispensed',
      quantity: 30, dispensedQuantity: 12, stockItemId: 'stock-1',
      serviceCatalogId: 'catalog-1', ServiceCatalog: { id: 'catalog-1' },
      StockItem: { id: 'stock-1', name: 'Amoxicillin 500mg', drugCode: 'DRUG-1', isNHISCovered: true },
    };
    const { run } = generate({
      attendanceType: 'general_consultation',
      encounterCategory: 'opd',
      diagnosisTariffs: [{ tariff: tariff('OPDC06A'), isPrimary: true }],
      medications: [medicine],
    });

    const { claim } = await run();
    const medicineLine = lines(claim).find((item: any) => item.itemCategory === 'medicine');
    expect(medicineLine).toMatchObject({ quantity: 12, unitPrice: 5, lineTotal: 60 });
    expect(claim.totalClaimAmount).toBe(160);
  });

  it('keeps OPD lab and scan codes for traceability but does not submit investigation lines separately (NHIA rule 241)', async () => {
    const labTests = [{
      id: 'lab-protein', status: 'completed', requestedAt: serviceDate,
      LabTestTemplate: { investigationCode: 'INVE02D', name: '24hr Urine for Protein' },
      ServiceCatalog: {
        id: 'catalog-lab-protein', name: '24hr Urine for Protein', nhisServiceCode: 'INVE02D',
        isNHISCovered: true, pricing: [{ nhisPrice: 18.25 }],
      },
    }];
    const scans = [{
      id: 'scan-breast', status: 'completed', requestedAt: serviceDate,
      ScanTemplate: { investigationCode: 'INVE30E', name: 'Breast Ultrasound' },
      ServiceCatalog: {
        id: 'catalog-breast-ultrasound', name: 'Breast Ultrasound', nhisServiceCode: 'INVE30E',
        isNHISCovered: true, pricing: [{ nhisPrice: 38.57 }],
      },
    }];
    const { run } = generate({
      attendanceType: 'general_consultation',
      encounterCategory: 'opd',
      diagnosisTariffs: [{ tariff: tariff('OPDC06A'), isPrimary: true }],
      labTests,
      scans,
    });

    const { claim } = await run();
    const investigationLines = lines(claim).filter((item: any) => item.itemCategory === 'investigation');
    expect(investigationLines).toEqual([]);
    expect(claim.labTestCodes).toEqual(['INVE02D']);
    expect(claim.scanCodes).toEqual(['INVE30E']);
    expect(claim.totalClaimAmount).toBe(100);
  });

  it('creates a diagnosis-free DIA claim for standalone investigations under INVE', async () => {
    const { run } = generate({
      attendanceType: 'general_consultation',
      encounterCategory: 'outpatient',
      diagnoses: [],
      procedures: [],
      labTests: [{
        id: 'lab-dia', status: 'completed', name: 'Random Blood Glucose', completedAt: serviceDate,
        LabTestTemplate: { investigationCode: 'INVE46D', name: 'Random Blood Glucose' },
        ServiceCatalog: { id: 'lab-dia-service', name: 'Random Blood Glucose', nhisServiceCode: 'INVE46D', serviceType: 'lab_test', isNHISCovered: true, pricing: [{ nhisPrice: 12.5 }] },
      }],
      scans: [{
        id: 'scan-dia', status: 'completed', name: 'Abdominal Ultrasound', completedAt: serviceDate,
        ScanTemplate: { investigationCode: 'INVE30E', name: 'Abdominal Ultrasound' },
        ServiceCatalog: { id: 'scan-dia-service', name: 'Abdominal Ultrasound', nhisServiceCode: 'INVE30E', serviceType: 'scan', isNHISCovered: true, pricing: [{ nhisPrice: 38.57 }] },
      }],
    });
    const { claim } = await run();
    expect(claim.typeOfService).toBe('DIA');
    expect(claim.mdcCode).toBe('INVE');
    expect(claim.principalGDRG).toBe('');
    expect(claim.diagnosisCodes).toEqual([]);
    expect(claim.gdrgCodes).toEqual([]);
    expect(lines(claim).map((item: any) => item.code)).toEqual(['INVE46D', 'INVE30E']);
    expect(claim.totalClaimAmount).toBe(51.07);
  });

  it('excludes medicines with missing NHIS coverage rules without blocking claim generation', async () => {
    const medicine = {
      id: 'med-uncovered', name: 'Paracetamol Infusion, 1g/100mL', status: 'dispensed',
      quantity: 1, dispensedQuantity: 1, stockItemId: 'stock-uncovered',
      serviceCatalogId: 'catalog-uncovered', ServiceCatalog: { id: 'catalog-uncovered' },
      StockItem: { id: 'stock-uncovered', name: 'Paracetamol Infusion, 1g/100mL', drugCode: 'DRUG-UNLISTED', isNHISCovered: false },
    };
    const { tx, run } = generate({
      attendanceType: 'general_consultation',
      encounterCategory: 'opd',
      diagnosisTariffs: [{ tariff: tariff('OPDC06A'), isPrimary: true }],
      medications: [medicine],
    });
    tx.stockItemPayerRule.findUnique.mockResolvedValue(null);

    const { claim } = await run();

    expect(lines(claim).some((item: any) => item.itemCategory === 'medicine')).toBe(false);
    expect(claim.totalClaimAmount).toBe(100);
    expect(tx.insuranceClaim.create).toHaveBeenCalledOnce();
  });

  it('excludes medicines whose NHIS coverage has expired without blocking claim generation', async () => {
    const medicine = {
      id: 'med-expired', name: 'Expired coverage medicine', status: 'dispensed',
      quantity: 1, dispensedQuantity: 1, stockItemId: 'stock-expired',
      serviceCatalogId: 'catalog-expired', ServiceCatalog: { id: 'catalog-expired' },
      StockItem: { id: 'stock-expired', name: 'Expired coverage medicine', drugCode: 'DRUG-EXPIRED', isNHISCovered: true },
    };
    const { tx, run } = generate({
      attendanceType: 'general_consultation',
      encounterCategory: 'opd',
      diagnosisTariffs: [{ tariff: tariff('OPDC06A'), isPrimary: true }],
      medications: [medicine],
    });
    tx.stockItemPayerRule.findUnique.mockResolvedValue({
      isCovered: true, authorizationRequired: false, prescribingLevel: 'A',
      effectiveFrom: new Date('2025-01-01'), effectiveTo: new Date('2026-01-01'),
      tariffPrice: 5, copaymentMode: 'none', copaymentAmount: null, copaymentPercentage: null,
    });

    const { claim } = await run();

    expect(lines(claim).some((item: any) => item.itemCategory === 'medicine')).toBe(false);
    expect(tx.insuranceClaim.create).toHaveBeenCalledOnce();
  });

  it('generates a medicine claim when prior authorisation is blank (Not Required)', async () => {
    const medicine = {
      id: 'med-1', name: 'Amoxicillin 500mg', status: 'dispensed',
      quantity: 30, dispensedQuantity: 12, stockItemId: 'stock-1',
      serviceCatalogId: 'catalog-1', ServiceCatalog: { id: 'catalog-1' },
      StockItem: { id: 'stock-1', name: 'Amoxicillin 500mg', drugCode: 'DRUG-1', isNHISCovered: true },
    };
    const { tx, run } = generate({
      attendanceType: 'general_consultation',
      encounterCategory: 'opd',
      diagnosisTariffs: [{ tariff: tariff('OPDC06A'), isPrimary: true }],
      medications: [medicine],
    });
    tx.stockItemPayerRule.findUnique.mockResolvedValue({
      isCovered: true, authorizationRequired: null, prescribingLevel: 'A',
      effectiveFrom: new Date('2025-01-01'), effectiveTo: null, tariffPrice: 5,
      copaymentMode: 'none', copaymentAmount: null, copaymentPercentage: null,
    });

    const { claim } = await run();
    expect(lines(claim).some((item: any) => item.itemCategory === 'medicine')).toBe(true);
  });

  it('bills a day-case dressing under its ZOOM code, not the theatre code it also links', async () => {
    const { run } = generate({
      attendanceType: 'general_consultation',
      encounterCategory: 'daycase',
      admission: { admissionType: 'elective', admissionDate: serviceDate, dischargeDate: serviceDate },
      diagnosisTariffs: [{ tariff: tariff('OPDC06A'), isPrimary: true }],
      procedureTariffs: [
        { tariff: tariff('ORTH05A'), isPrimary: true },
        { tariff: tariff('ZOOM07A'), isPrimary: false },
      ],
    });

    const { claim } = await run();

    expect(claim.principalGDRG).toBe('ZOOM07A');
    expect(gdrgLine(claim).clinician).toBe('LIC-001');
    expect(gdrgLine(claim).prescriberNo).toBe('LIC-001');
    expect(claim.typeOfService).toBe('OPD');
    expect(procedureLine(claim).gdrgTariffId).toBe('t-ZOOM07A');
  });

  it('uses ZOOM02 for a detention-observation admission and sends the claim as OPD', async () => {
    const { run } = generate({
      attendanceType: 'emergency_acute',
      encounterCategory: 'ipd',
      admission: { admissionType: 'detention_observation', admissionDate: serviceDate, dischargeDate: serviceDate },
      zoomTariffs: [tariff('ZOOM02A')],
    });

    const { claim } = await run();
    expect(claim.principalGDRG).toBe('ZOOM02A');
    expect(claim.typeOfService).toBe('OPD');
    expect(claim.serviceOutcome).toBe('DISC');
  });

  it('uses the age-appropriate inpatient referral ZOOM code and marks the claim transferred out', async () => {
    const { run } = generate({
      attendanceType: 'general_consultation',
      encounterCategory: 'ipd',
      admission: { admissionType: 'emergency', admissionDate: serviceDate, dischargeDate: serviceDate },
      attendanceStatus: 'referred',
      referral: { referralType: 'outgoing', referredToFacility: 'Tamale Teaching Hospital' },
      diagnosisTariffs: [{ tariff: tariff('MEDI28A'), isPrimary: true }],
      zoomTariffs: [tariff('ZOOM03A')],
    });

    const { claim } = await run();
    expect(claim.principalGDRG).toBe('MEDI28A');
    expect(claim.serviceOutcome).toBe('TFOT');
    expect(claim.metadata.referringFacility).toBe('Tamale Teaching Hospital');
    expect(procedureLine(claim, 'ZOOM03A').code).toBe('ZOOM03A');
    expect(procedureLine(claim, 'ZOOM03A').gdrgTariffId).toBe('t-ZOOM03A');
  });

  it('uses the ZOOM family-planning code for a recorded DMPA service', async () => {
    const { run } = generate({
      attendanceType: 'general_consultation',
      encounterCategory: 'opd',
      familyPlanningServices: [{ method: 'injectable_dmpa', serviceDate }],
      zoomTariffs: [tariff('ZOOM12A')],
    });

    const { claim } = await run();
    expect(claim.principalGDRG).toBe('ZOOM12A');
    expect(claim.typeOfService).toBe('OPD');
    expect(procedureLine(claim, 'ZOOM12A').code).toBe('ZOOM12A');
    expect(claim.procedureCodes).toContain('ZOOM12A');
  });

  it('recognises a direct ZOOM05 dressing procedure even when attendance category is OPD', async () => {
    const { run } = generate({
      attendanceType: 'general_consultation',
      encounterCategory: 'opd',
      procedureCode: 'ZOOM05A',
      procedureTariffs: [{ tariff: tariff('ZOOM05A'), isPrimary: true }],
    });

    const { claim } = await run();
    expect(claim.principalGDRG).toBe('ZOOM05A');
    expect(claim.typeOfService).toBe('OPD');
    expect(procedureLine(claim).code).toBe('ZOOM05A');
  });

  it('keeps a theatre G-DRG off an outpatient claim whose diagnosis only links OPDC', async () => {
    const { run } = generate({
      attendanceType: 'general_consultation',
      encounterCategory: 'opd',
      diagnosisTariffs: [{ tariff: tariff('OPDC06A'), isPrimary: true }],
      procedureTariffs: [{ tariff: tariff('ASUR30A'), isPrimary: true }],
    });

    const { claim } = await run();

    expect(claim.principalGDRG).toBe('OPDC06A');
    expect(claim.typeOfService).toBe('OPD');
    expect(claim.mdcCode).toBe('OPDC');
    // The operation is still listed - the payer wants to see it - but it is priced under the
    // outpatient package the visit can bill, so the claim carries no surgical specialty.
    expect(procedureLine(claim).gdrgTariffId).toBe('t-OPDC06A');
  });

  it('prices an admitted pregnancy as the obstetric admission it is, not as a booking visit', async () => {
    const { run } = generate({
      attendanceType: 'antenatal',
      encounterCategory: 'ipd',
      admission: { admissionType: 'emergency', admissionDate: serviceDate, dischargeDate: new Date('2026-10-28T09:00:00.000Z') },
      diagnosisTariffs: [
        { tariff: tariff('OPDC02A'), isPrimary: true },
        { tariff: tariff('OBGY09A'), isPrimary: false },
      ],
    });

    const { claim } = await run();

    expect(claim.principalGDRG).toBe('OBGY09A');
    expect(claim.typeOfService).toBe('IPD');
    expect(claim.mdcCode).toBe('OBGY');
    expect(claim.datesOfService).toHaveLength(2);
  });

  it('still bills a routine antenatal visit under the bundled antenatal code', async () => {
    const { run } = generate({
      attendanceType: 'antenatal',
      encounterCategory: 'opd',
      diagnosisTariffs: [{ tariff: tariff('OPDC02A'), isPrimary: true }],
    });

    const { claim } = await run();

    expect(claim.principalGDRG).toBe('OPDC02A');
    expect(claim.typeOfService).toBe('OPD');
    expect(claim.typeOfAttendance).toBe('ANC');
    expect(gdrgLine(claim).code).toBe('OPDC02A');
  });
});

/**
 * The manual prices every day of a stay inside that stay's G-DRG, so an outpatient claim dated while
 * the same patient occupies a bed elsewhere is a duplicate the payer reverses. The demo had 310 of
 * them; the rule doc calls it out and nothing in the app checked it.
 */
describe('NHIS claims are not dated on top of an admission', () => {
  const stayDuringVisit = {
    admissionNumber: 'ADM-77',
    admissionDate: new Date('2026-10-20T08:00:00.000Z'),
    dischargeDate: new Date('2026-10-28T09:00:00.000Z'),
  };

  it('refuses an outpatient visit dated inside another admission of the same patient', async () => {
    const { tx, run } = generate({
      attendanceType: 'specialist_consultation',
      encounterCategory: 'opd',
      diagnosisTariffs: [{ tariff: tariff('OPDC06A'), isPrimary: true }],
      otherStay: stayDuringVisit,
    });

    await expect(run()).rejects.toThrow(/inside inpatient stay ADM-77/);
    expect(tx.insuranceClaim.create).not.toHaveBeenCalled();
  });

  it('looks only at inpatient stays, so a day case still claims its own bed-day', async () => {
    const { tx, run } = generate({
      attendanceType: 'general_consultation',
      encounterCategory: 'daycase',
      admission: { admissionType: 'elective', admissionDate: serviceDate, dischargeDate: serviceDate },
      diagnosisTariffs: [{ tariff: tariff('OPDC06A'), isPrimary: true }],
      procedureTariffs: [{ tariff: tariff('ZOOM05A'), isPrimary: true }],
    });

    const { claim } = await run();

    expect(claim.typeOfService).toBe('OPD');
    const where = tx.admission.findFirst.mock.calls[0][0].where;
    expect(where.attendance.encounterCategory).toBe('ipd');
    expect(where.attendance.id).toEqual({ not: 'attendance-1' });
  });

  it('refuses a draft that was edited onto a day of the patient admission', async () => {
    const { service, prisma } = setupFinalize(draft([
      { id: 'line-gdrg', itemCategory: 'gdrg', code: 'OPDC06A', lineTotal: 28.7, gdrgTariff: { gdrgCode: 'OPDC06A' } },
    ]), stayDuringVisit);

    await expect(service.finalizeClaim('claim-1', 'user-1'))
      .rejects.toThrow(/inside inpatient stay ADM-77/);
    expect(prisma.insuranceClaim.update).not.toHaveBeenCalled();
  });
});

describe('NHIS claim finalization checks every line, not only the header', () => {

  it('refuses an outpatient claim hiding a surgical G-DRG on one of its lines', async () => {
    const { service, prisma } = setupFinalize(draft([
      { id: 'line-gdrg', itemCategory: 'gdrg', code: 'OPDC06A', lineTotal: 28.7, gdrgTariff: { gdrgCode: 'OPDC06A' } },
      { id: 'line-proc', itemCategory: 'procedure', code: 'PROC-ASUR30A', lineTotal: 0, gdrgTariff: { gdrgCode: 'ASUR30A' } },
    ]));

    await expect(service.finalizeClaim('claim-1', 'user-1'))
      .rejects.toThrow(/An outpatient claim reports OPDC only — remove ASUR/);
    expect(prisma.insuranceClaim.update).not.toHaveBeenCalled();
  });

  it('refuses an inpatient claim that reports the outpatient scheme on a line', async () => {
    const { service } = setupFinalize(draft([
      { id: 'line-gdrg', itemCategory: 'gdrg', code: 'OBGY09A', lineTotal: 147.97, gdrgTariff: { gdrgCode: 'OBGY09A' } },
      { id: 'line-dx', itemCategory: 'diagnosis', code: 'O42.9', lineTotal: 0, gdrgTariff: { gdrgCode: 'OPDC02A' } },
    ], {
      typeOfService: 'IPD',
      mdcCode: 'OBGY',
      principalGDRG: 'OBGY09A',
      totalClaimAmount: 147.97,
      Attendance: { dateTime: serviceDate, Admission: { admissionDate: serviceDate } },
    }));

    await expect(service.finalizeClaim('claim-1', 'user-1'))
      .rejects.toThrow(/inpatient claim must report the clinical specialty|OPDC is the outpatient scheme/);
  });

  it('finalizes a claim whose lines all bill the case it reports', async () => {
    const { service, prisma } = setupFinalize(draft([
      { id: 'line-gdrg', itemCategory: 'gdrg', code: 'ZOOM07A', lineTotal: 81.59, gdrgTariff: { gdrgCode: 'ZOOM07A' } },
      { id: 'line-proc', itemCategory: 'procedure', code: 'PROC-ORTH05A', lineTotal: 0, gdrgTariff: { gdrgCode: 'ZOOM07A' } },
      { id: 'line-dx', itemCategory: 'diagnosis', code: 'L03.1', lineTotal: 0, gdrgTariff: { gdrgCode: 'OPDC06A' } },
    ], { principalGDRG: 'ZOOM07A', totalClaimAmount: 81.59 }));

    const claim = await service.finalizeClaim('claim-1', 'user-1');

    expect(claim.status).toBe('finalized');
    expect(prisma.insuranceClaim.update).toHaveBeenCalled();
  });
});
