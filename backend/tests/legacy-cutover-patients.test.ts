import { describe, expect, it } from 'vitest';
import { buildLookups, mapPatient } from '../src/migration/hospitalbooks/patientMapper';
import { planPatients } from '../src/migration/hospitalbooks/patientPlanner';
import { assertApplyAllowed, targetDatabaseName } from '../src/migration/hospitalbooks/targetGuard';

// All data below is invented. Never use real patient data in tests.
const NOW = new Date('2026-12-25T12:00:00Z');
const lookups = buildLookups({
  Marital_Status: [{ Marital_Status_ID: 1, Description: 'Single' }],
  Occupation: [{ Occupation_ID: 4, Description: 'Trader' }],
  Titles: [{ Title_ID: 2, Description: 'Mr' }],
  Payment_Modes: [{ Payment_Mode_ID: 1, Description: 'Cash' }, { Payment_Mode_ID: 2, Description: 'NHIS' }],
});

const patient = (over: Record<string, unknown> = {}) => ({
  Patient_ID: 101, Folder_No: 'F0001', Title_ID: 2, First_Name: 'Kofi', Middle_Name: 'Test', Last_Name: 'Mensah',
  Gender_ID: 'M', Birth_Dt: '1990-05-01T00:00:00.000Z', Mobile_No: '0241112233', address: 'Plot 1', location: 'Tamale',
  Create_Dt: '2022-03-04T10:00:00.000Z', Create_by: 'cashier1', Balance: '-20.00', Photo: { $binaryHex: 'FFD8' }, Guid: 'abc',
  ...over,
});
const cashCard = { Card_ID: 1, Patient_ID: 101, Payment_Mode_ID: 1, Card_No: 'F0001CASH123', Start_Dt: '2022-03-04T00:00:00Z', End_Dt: '2322-03-04T00:00:00Z' };
const nhisCard = (over: Record<string, unknown> = {}) => ({ Card_ID: 5, Patient_ID: 101, Payment_Mode_ID: 2, Card_No: '1234567890', Start_Dt: '2025-01-01T00:00:00Z', End_Dt: '2027-01-01T00:00:00Z', ...over });
const ctx = (cards: any[] = [cashCard], otherInfo: any = null) => ({ cards, otherInfo, lookups, now: NOW });

describe('legacy patient mapping', () => {
  it('maps core fields and keeps legacy values in additionalInfo', () => {
    const { data, issues } = mapPatient(patient(), ctx([cashCard], { Patient_ID: 101, Marital_Status_ID: 1, Occupation_ID: 4, Next_Of_Kin: 'Ama', Email: 'k@example.com' }));
    expect(issues).toEqual([]);
    expect(data).toMatchObject({
      folderNumber: 'F0001', surname: 'Mensah', otherNames: 'Kofi Test', gender: 'male', contact: '0241112233',
      address: 'Plot 1, Tamale', maritalStatus: 'Single', paymentMode: 'cash', registeredBy: 'cashier1',
    });
    const legacy = (data!.additionalInfo as any).legacy;
    expect(legacy.patientId).toBe('101');
    expect(legacy.title).toBe('Mr');
    expect(legacy.storedBalance).toBe('-20.00');
    expect(legacy.otherInfo).toMatchObject({ occupation: 'Trader', nextOfKin: 'Ama' });
    expect(legacy.sourceRow.Photo).toBe('[binary kept in archive only]');
  });

  it('uses the latest NHIS card and marks expiry', () => {
    const active = mapPatient(patient(), ctx([cashCard, nhisCard()]));
    expect(active.data).toMatchObject({ paymentMode: 'nhis', nhisNumber: '1234567890', nhisActive: true });
    const expired = mapPatient(patient(), ctx([cashCard, nhisCard({ End_Dt: '2025-06-01T00:00:00Z' })]));
    expect(expired.data).toMatchObject({ paymentMode: 'nhis', nhisActive: false });
    expect(expired.issues).toContain('nhis_card_expired');
    const newest = mapPatient(patient(), ctx([nhisCard({ Card_ID: 5, Card_No: 'OLD' }), nhisCard({ Card_ID: 9, Card_No: 'NEW' })]));
    expect(newest.data?.nhisNumber).toBe('NEW');
  });

  it('does not treat the auto-created CASH card as insurance', () => {
    const { data, issues } = mapPatient(patient(), ctx([cashCard]));
    expect(data?.nhisNumber).toBeNull();
    expect(data?.insuranceDetails).toBeNull();
    expect(issues).not.toContain('other_card_types');
    const cards = (data!.additionalInfo as any).legacy.cards;
    expect(cards[0].autoCreatedCashCard).toBe(true);
  });

  it('does not import the placeholder mobile as a real phone number but keeps it in legacy', () => {
    const { data, issues } = mapPatient(patient({ Mobile_No: '0240000000' }), ctx());
    expect(issues).toContain('placeholder_mobile');
    expect(data?.phoneNumber).toBeNull();
    expect(data?.contact).toBe('');
    expect((data!.additionalInfo as any).legacy.mobileNo).toBe('0240000000');
  });

  it('flags implausible birth dates, unusual gender and missing names without dropping the patient', () => {
    const { data, issues } = mapPatient(patient({ Birth_Dt: '2212-01-01T00:00:00Z', Gender_ID: 'X', Last_Name: '' }), ctx());
    expect(issues).toEqual(expect.arrayContaining(['implausible_birth_date', 'unusual_gender', 'missing_surname']));
    expect(data?.gender).toBe('other');
    expect((data!.additionalInfo as any).legacy.birthDt).toBe('2212-01-01T00:00:00Z');
  });

  it('refuses a patient with no folder number', () => {
    const result = mapPatient(patient({ Folder_No: '  ' }), ctx());
    expect(result.data).toBeNull();
    expect(result.issues).toEqual(['missing_folder_number']);
  });
});

describe('legacy patient plan', () => {
  const base = { cards: [cashCard], otherInfo: [], lookups, now: NOW, newId: (() => { let n = 0; return () => `id-${++n}`; })(), nextFolderNumber: (() => { let n = 10000; return () => String(++n); })() };

  it('generates Veridian folder numbers instead of reusing HospitalBooks folder numbers', () => {
    const plan = planPatients({
      ...base,
      patients: [
        patient({ Patient_ID: 101, Folder_No: 'F0001' }),
        patient({ Patient_ID: 102, Folder_No: 'F0002' }),
        patient({ Patient_ID: 103, Folder_No: 'F0003' }),
        patient({ Patient_ID: 104, Folder_No: 'F0003' }),
        patient({ Patient_ID: 105, Folder_No: '' }),
      ],
      alreadyMapped: new Map([['101', 'existing-1']]),
      existingFolders: new Set(['10002']),
      nextFolderNumber: (() => { let n = 10000; return () => String(++n); })(),
    });
    const byKey = Object.fromEntries(plan.items.map(i => [i.sourceKey, i.action]));
    expect(byKey).toEqual({ '101': 'already_imported', '102': 'create', '103': 'conflict', '104': 'create', '105': 'create' });
    expect(plan.summary).toMatchObject({ sourceRows: 5, create: 3, alreadyImported: 1, conflicts: 1, errors: 0 });
    expect(plan.summary.issueCounts.folder_exists_in_veridian).toBe(1);
    expect(plan.items.find(i => i.sourceKey === '102')?.data?.folderNumber).toBe('10001');
    expect(plan.items.find(i => i.sourceKey === '103')?.data?.folderNumber).toBe('10002');
    expect(plan.items.find(i => i.sourceKey === '104')?.data?.folderNumber).toBe('10003');
    expect(plan.items.find(i => i.sourceKey === '105')?.data?.folderNumber).toBe('10004');
  });

  it('is repeatable: a second plan after import creates nothing', () => {
    const patients = [patient({ Patient_ID: 201, Folder_No: 'G1' }), patient({ Patient_ID: 202, Folder_No: 'G2' })];
    const first = planPatients({ ...base, patients, alreadyMapped: new Map(), existingFolders: new Set() });
    expect(first.summary.create).toBe(2);
    const imported = new Map(first.items.map(i => [i.sourceKey, i.targetId!]));
    const second = planPatients({ ...base, patients, alreadyMapped: imported, existingFolders: new Set(['G1', 'G2']) });
    expect(second.summary).toMatchObject({ create: 0, alreadyImported: 2, conflicts: 0 });
  });
});

describe('cutover target guard', () => {
  const url = 'postgresql://user:pw@localhost:5432/veridian_test?schema=public';
  it('reads the database name', () => expect(targetDatabaseName(url)).toBe('veridian_test'));
  it('allows a dry run without confirmation', () => expect(assertApplyAllowed({ apply: false, databaseUrl: url })).toBe('veridian_test'));
  it('refuses to write without or with the wrong confirmation', () => {
    expect(() => assertApplyAllowed({ apply: true, databaseUrl: url })).toThrow(/--confirm-target=veridian_test/);
    expect(() => assertApplyAllowed({ apply: true, confirmTarget: 'veridian_live', databaseUrl: url })).toThrow(/does not match/);
  });
  it('allows a write when the confirmation matches', () => expect(assertApplyAllowed({ apply: true, confirmTarget: 'veridian_test', databaseUrl: url })).toBe('veridian_test'));
});
