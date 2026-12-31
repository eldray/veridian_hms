import { describe, expect, it } from 'vitest';
import { buildAttendanceLookups, classifyAttendanceType, classifyOutcome, classifyPaymentMode, mapAttendance } from '../src/migration/hospitalbooks/attendanceMapper';
import { planAttendances } from '../src/migration/hospitalbooks/attendancePlanner';

// Invented data only.
const NOW = new Date('2026-12-25T12:00:00Z');
const lookups = buildAttendanceLookups({
  Attendance_Status: [
    { Status_ID: 1, Description: 'Complete', Has_Value: true, Allow_Update: false },
    { Status_ID: 2, Description: 'Pending', Has_Value: true, Allow_Update: true },
  ],
  Attendance_Types: [{ Attendance_Type_ID: 1, Description: 'General Consultation' }, { Attendance_Type_ID: 2, Description: 'Antenatal Care' }],
  Outcome: [{ Outcome_ID: 1, Description: 'Discharged' }, { Outcome_ID: 2, Description: 'Referred' }, { Outcome_ID: 3, Description: 'Died' }],
  OPD_IPD: [{ OPD_IPD_ID: 1, Code: 'OPD', Description: 'Out Patient' }, { OPD_IPD_ID: 2, Code: 'IPD', Description: 'In Patient' }],
  Billing_Modules: [{ Billing_Module_ID: 1, Name: 'Cash' }, { Billing_Module_ID: 2, Name: 'NHIS' }, { Billing_Module_ID: 4, Name: 'Private Insurance' }],
});
const row = (over: Record<string, unknown> = {}) => ({
  Attendance_ID: 9001, Patient_ID: 101, Card_ID: 5, Billing_Module_ID: 2, OPD_IPD_ID: 1, Attendance_Type_ID: 1, Outcome_ID: 1, Status_ID: 1,
  Start_Dt: '2025-03-10T00:00:00.000Z', Start_Tm: '1970-01-01T08:30:00.000Z', End_Dt: '2025-03-10T00:00:00.000Z', EndTime: '09:15:00',
  Create_Dt: '2025-03-10T08:31:00.000Z', Create_by: 'records1', verify_code: '12345', amt_total: '150.00', amt_patient: '20.00', amt_accreditor: '130.00',
  Remarks: 'fever', patient_sign: { $binaryHex: 'AA' }, ...over,
});
const ctx = (over: Record<string, unknown> = {}) => ({ patientTargetId: 'pat-1', lookups, systemUserId: 'sys', now: NOW, nextAttendanceNumber: () => '10001', ...over });

describe('legacy attendance classification', () => {
  it('decodes payment modes (module 1 cash, 2 NHIS) and respects overrides', () => {
    expect(classifyPaymentMode('1', null)).toBe('cash');
    expect(classifyPaymentMode('2', null)).toBe('nhis');
    expect(classifyPaymentMode('4', 'Private Insurance')).toBe('private_insurance');
    expect(classifyPaymentMode('5', 'Staff Medical')).toBe('corporate');
    expect(classifyPaymentMode('4', 'Private Insurance', { '4': 'corporate' })).toBe('corporate');
  });
  it('decodes types and outcomes by name', () => {
    expect(classifyAttendanceType('Antenatal Care')).toBe('antenatal');
    expect(classifyAttendanceType('Something odd')).toBe('general_consultation');
    expect(classifyOutcome('Died')).toBe('expired');
    expect(classifyOutcome('Referred out')).toBe('referred');
    expect(classifyOutcome('Discharged')).toBeNull();
  });
});

describe('legacy attendance mapping', () => {
  it('maps a completed NHIS visit, locks it and keeps legacy amounts', () => {
    const { data, issues } = mapAttendance(row(), ctx());
    expect(issues).toEqual([]);
    expect(data).toMatchObject({
      attendanceNumber: '10001', patientId: 'pat-1', paymentMode: 'nhis', nhisCCC: '12345', status: 'completed',
      encounterCategory: 'opd', visitCategory: 'general', createdById: 'sys', finalizedById: 'sys', medicalNotes: 'fever',
    });
    expect(data!.dateTime.toISOString()).toBe('2025-03-10T08:30:00.000Z');
    expect(data!.finalizedAt?.toISOString()).toBe('2025-03-10T09:15:00.000Z');
    const legacy = (data!.clinicalNotes as any).legacy;
    expect(legacy.amounts).toMatchObject({ total: 150, patient: 20, accreditor: 130 });
    expect(legacy.sourceRow.patient_sign).toBe('[binary kept in archive only]');
  });

  it('keeps open visits open and flags open inpatients for the admission step', () => {
    const open = mapAttendance(row({ Status_ID: 2, OPD_IPD_ID: 2, End_Dt: null }), ctx());
    expect(open.data).toMatchObject({ status: 'in_progress', finalizedAt: null, finalizedById: null, encounterCategory: 'ipd', visitCategory: 'inpatient' });
    expect(open.issues).toEqual(expect.arrayContaining(['open_attendance', 'open_ipd_needs_admission']));
  });

  it('maps closed inpatients to discharged, deaths to expired and referrals to referred', () => {
    expect(mapAttendance(row({ OPD_IPD_ID: 2 }), ctx()).data?.status).toBe('discharged');
    const died = mapAttendance(row({ Outcome_ID: 3 }), ctx());
    expect(died.data).toMatchObject({ status: 'expired', clinicalOutcome: 'deceased' });
    expect(mapAttendance(row({ Outcome_ID: 2 }), ctx()).data?.status).toBe('referred');
  });

  it('replaces a mistyped start date with the system created time and flags it, keeping the original', () => {
    const { data, issues } = mapAttendance(row({ Start_Dt: '2011-01-05T00:00:00Z' }), ctx());
    expect(issues).toContain('implausible_start_date');
    expect(data!.dateTime.toISOString()).toBe('2025-03-10T08:31:00.000Z');
    expect((data!.clinicalNotes as any).legacy.startDt).toBe('2011-01-05T00:00:00Z');
    expect(mapAttendance(row({ Start_Dt: '2212-11-19T00:00:00Z' }), ctx()).issues).toContain('implausible_start_date');
  });

  it('keeps a valid start date even when the record was created much later (bulk re-stamping)', () => {
    const { data, issues } = mapAttendance(row({ Start_Dt: '2022-02-01T00:00:00Z', Create_Dt: '2024-06-01T08:00:00Z' }), ctx());
    expect(issues).not.toContain('implausible_start_date');
    expect(data!.dateTime.toISOString()).toBe('2022-02-01T08:30:00.000Z');
    expect(data!.createdAt.toISOString()).toBe('2024-06-01T08:00:00.000Z');
  });

  it('treats a start date before the legacy system existed as a typing error', () => {
    const { data, issues } = mapAttendance(row({ Start_Dt: '2019-12-01T00:00:00Z' }), ctx());
    expect(issues).toContain('implausible_start_date');
    expect(data!.dateTime.toISOString()).toBe('2025-03-10T08:31:00.000Z');
  });

  it('flags NHIS visits without a valid claim check code; accepts the child suffix', () => {
    expect(mapAttendance(row({ verify_code: null }), ctx()).issues).toContain('nhis_ccc_missing');
    expect(mapAttendance(row({ verify_code: 'abc' }), ctx()).issues).toContain('nhis_ccc_invalid');
    expect(mapAttendance(row({ verify_code: '12345B' }), ctx()).data?.nhisCCC).toBe('12345');
    expect(mapAttendance(row({ Billing_Module_ID: 1, verify_code: null }), ctx()).issues).not.toContain('nhis_ccc_missing');
  });

  it('refuses visits whose patient was not imported', () => {
    const result = mapAttendance(row(), ctx({ patientTargetId: null }));
    expect(result.data).toBeNull();
    expect(result.issues).toEqual(['patient_not_imported']);
  });
});

describe('legacy attendance plan', () => {
  const base = { lookups, systemUserId: 'sys', now: NOW, newId: (() => { let n = 0; return () => `att-${++n}`; })(), nextAttendanceNumber: (() => { let n = 10000; return () => String(++n); })() };
  it('creates, skips already imported, errors on unknown patient and counts the decode table', () => {
    const plan = planAttendances({
      ...base,
      attendances: [row({ Attendance_ID: 1 }), row({ Attendance_ID: 2 }), row({ Attendance_ID: 3, Patient_ID: 999 }), row({ Attendance_ID: 4, Billing_Module_ID: 1, verify_code: null })],
      patientMap: new Map([['101', 'pat-1']]),
      alreadyMapped: new Map([['2', 'existing']]),
    });
    expect(plan.summary).toMatchObject({ sourceRows: 4, create: 2, alreadyImported: 1, errors: 1 });
    expect(plan.summary.issueCounts.patient_not_imported).toBe(1);
    expect(plan.summary.decodeTable['billing module 2 NHIS -> payment mode nhis']).toBe(1);
    expect(plan.summary.decodeTable['billing module 1 Cash -> payment mode cash']).toBe(1);
  });
  it('is repeatable', () => {
    const attendances = [row({ Attendance_ID: 10 }), row({ Attendance_ID: 11 })];
    const first = planAttendances({ ...base, attendances, patientMap: new Map([['101', 'pat-1']]), alreadyMapped: new Map() });
    expect(first.summary.create).toBe(2);
    const second = planAttendances({ ...base, attendances, patientMap: new Map([['101', 'pat-1']]), alreadyMapped: new Map(first.items.map(i => [i.sourceKey, i.targetId!])) });
    expect(second.summary).toMatchObject({ create: 0, alreadyImported: 2 });
  });

  it('closes stale open visits only when asked, and flags them', () => {
    const open = row({ Status_ID: 2, OPD_IPD_ID: 2, Start_Dt: '2022-01-05T00:00:00.000Z', Create_Dt: '2022-01-05T08:00:00.000Z', Outcome_ID: 1 });
    const asIs = mapAttendance(open, ctx());
    expect(asIs.data!.status).toBe('in_progress');
    const closed = mapAttendance(open, ctx({ closeStaleOpenAfterDays: 30 }));
    expect(closed.data!.status).toBe('discharged');
    expect(closed.data!.finalizedAt).not.toBeNull();
    expect(closed.issues).toContain('stale_open_closed');
    expect((closed.data!.clinicalNotes as any).legacy.status).toBe('Pending');
    const recent = mapAttendance(row({ Status_ID: 2, OPD_IPD_ID: 2, Start_Dt: '2026-12-20T00:00:00.000Z', Create_Dt: '2026-12-20T08:00:00.000Z' }), ctx({ closeStaleOpenAfterDays: 30 }));
    expect(recent.data!.status).toBe('in_progress');
  });
});
