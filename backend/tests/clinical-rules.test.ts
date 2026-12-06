import { describe, it, expect } from 'vitest';
import { runClinicalRules, ClaimInput } from '../src/modules/clinicalRules';

const med = (code: string, qty: number | null = 1, extra: Record<string, unknown> = {}) => ({ code, qty, date: '2026-10-02', ...extra });
const dx = (name: string, icd: string, gdrg = 'OPDC06A') => ({ name, icd, gdrg });
const base = (over: Partial<ClaimInput>): ClaimInput => ({
  type: 'OPD', sex: 'M', ageYears: 30, serviceDate: '2026-10-02', principalGdrg: 'OPDC06A', diagnoses: [], medicines: [], ...over,
});
const ids = (input: ClaimInput) => runClinicalRules(input).map((f) => f.ruleId);

describe('clinical rules: prescribing vs diagnosis', () => {
  it('flags an antibiotic for gastroenteritis alone, not for typhoid or trauma', () => {
    expect(ids(base({ diagnoses: [dx('GASTROENTERITIS', 'A09')], medicines: [med('CIPROFTA1')] }))).toContain('abx-dx');
    expect(ids(base({ diagnoses: [dx('TYPHOID FEVER', 'A01.0')], medicines: [med('CIPROFTA1')] }))).not.toContain('abx-dx');
    expect(ids(base({ diagnoses: [dx('FRACTURE OF FOREARM', 'S52.9')], medicines: [med('AMOXICCA1')] }))).not.toContain('abx-dx');
  });

  it('does not flag antibiotics on a delivery claim', () => {
    const f = runClinicalRules(base({
      type: 'IPD', sex: 'F', diagnoses: [dx('NORMAL DELIVERY', 'O80', 'OBGY08A')], principalGdrg: 'OBGY08A', medicines: [med('CEFUROIN1'), med('OMEPRATA1')],
    }));
    expect(f.map((x) => x.ruleId)).not.toContain('abx-dx');
  });

  it('flags flucloxacillin for iron deficiency as high, accepts it for cellulitis', () => {
    const f = runClinicalRules(base({ diagnoses: [dx('IRON DEFICIENCY ANAEMIA', 'D50.9')], medicines: [med('FLUCLOCA1')] }));
    expect(f.find((x) => x.ruleId === 'fluclox-dx')?.severity).toBe('high');
    expect(ids(base({ diagnoses: [dx('CELLULITIS', 'L03.9')], medicines: [med('FLUCLOCA1')] }))).not.toContain('fluclox-dx');
  });

  it('flags an antimalarial without a malaria diagnosis', () => {
    expect(ids(base({ diagnoses: [dx('BRONCHITIS', 'J40')], medicines: [med('ARTLUMTA1')] }))).toContain('malaria-drug');
    expect(ids(base({ diagnoses: [dx('MALARIA', 'B50.9')], medicines: [med('ARTLUMTA1')] }))).not.toContain('malaria-drug');
  });

  it('accepts a PPI given with an NSAID, flags a lone PPI for typhoid', () => {
    expect(ids(base({ diagnoses: [dx('ARTHRITIS', 'M19.9')], medicines: [med('DICLOFTA1'), med('OMEPRACA1')] }))).not.toContain('gi-dx');
    expect(ids(base({ diagnoses: [dx('TYPHOID FEVER', 'A01.0')], medicines: [med('OMEPRACA1')] }))).toContain('gi-dx');
  });

  it('flags a paediatric form for an adult and an adult drug for a child', () => {
    expect(ids(base({ ageYears: 38, diagnoses: [dx('MALNUTRITION', 'E46')], medicines: [med('MULTIVSY1')] }))).toContain('age-drug');
    expect(ids(base({ ageYears: 5, diagnoses: [dx('HYPERTENSION', 'I10')], medicines: [med('AMLODITA1')] }))).toContain('age-drug');
    expect(ids(base({ ageYears: 40, diagnoses: [dx('HYPERTENSION', 'I10')], medicines: [med('AMLODITA1')] }))).not.toContain('age-drug');
  });
});

describe('clinical rules: data quality and tariff review', () => {
  it('flags zero or blank quantity as high', () => {
    const f = runClinicalRules(base({ diagnoses: [dx('MALARIA', 'B50.9')], medicines: [med('ARTLUMTA1', 0), med('PARACETA1', null)] }));
    const q = f.find((x) => x.ruleId === 'qty-zero');
    expect(q?.severity).toBe('high');
    expect(q?.lines).toEqual([0, 1]);
  });

  it('flags a repeated medicine code on the same date but not repeated IV fluids on an admission', () => {
    expect(ids(base({ diagnoses: [dx('MALARIA', 'B50.9')], medicines: [med('PARACETA1'), med('PARACETA1')] }))).toContain('dup-med');
    expect(ids(base({ type: 'IPD', diagnoses: [dx('MALARIA', 'B50.9')], medicines: [med('RINLACIN1'), med('RINLACIN1')] }))).not.toContain('dup-med');
  });

  it('flags no diagnosis, vague diagnosis, malformed and mismatched ICD', () => {
    expect(ids(base({ medicines: [med('PARACETA1')] }))).toContain('no-dx');
    expect(ids(base({ diagnoses: [dx('FEVER', 'R50.9')] }))).toContain('vague-dx');
    expect(ids(base({ diagnoses: [dx('MALARIA', 'ICD')] }))).toContain('icd-format');
    expect(ids(base({ diagnoses: [dx('MALARIA', 'I10')] }))).toContain('icd-mismatch');
    expect(ids(base({ diagnoses: [dx('MALARIA', 'B50.9')] }))).not.toContain('icd-mismatch');
  });

  it('flags an IV on a plain OPD attendance and a ZOOM02 without IV', () => {
    expect(ids(base({ diagnoses: [dx('MALARIA', 'B50.9')], medicines: [med('DESOCHIN1')] }))).toContain('inj-opd');
    expect(ids(base({ diagnoses: [dx('MALARIA', 'B50.9')], principalGdrg: 'ZOOM02A', medicines: [med('PARACETA1')] }))).toContain('zoom-iv');
    expect(ids(base({ diagnoses: [dx('MALARIA', 'B50.9')], principalGdrg: 'ZOOM02A', medicines: [med('RINLACIN1')] }))).not.toContain('zoom-iv');
  });

  it('returns findings most severe first and never throws on empty input', () => {
    const f = runClinicalRules(base({ diagnoses: [dx('MALARIA', 'ICD')], medicines: [med('ARTLUMTA1', 0)] }));
    expect(f[0].severity).toBe('high');
    expect(() => runClinicalRules(base({}))).not.toThrow();
  });
});

import { checkAttendance } from '../src/modules/clinicalRules/AttendanceChecks';

describe('clinical checks for a Veridian attendance', () => {
  const att = {
    id: 'a1', attendanceNumber: 'ATT-1', attendanceType: 'emergency_acute', dateTime: new Date('2026-10-02T09:00:00Z'),
    Patient: { gender: 'male', dateOfBirth: new Date('1988-03-01') },
    Admission: null,
    AttendanceDiagnosis: [{
      diagnosisType: 'primary', icdCode: 'K29.7', createdAt: new Date(),
      Diagnosis: { name: 'GASTROENTERITIS', icdCode: 'A09', gdrgTariffDiagnoses: [{ gdrgTariff: { gdrgCode: 'OPDC06A', description: 'General OPD' } }] },
    }],
    Medication: [
      { status: 'prescribed', quantity: 0, name: 'Ciprofloxacin', dosage: '500mg', frequency: 'BD', duration: '5 days', prescribedAt: new Date('2026-10-02'), StockItem: { drugCode: 'CIPROFTA1', name: 'Ciprofloxacin' } },
    ],
    Procedure: [],
  };
  const prisma: any = { attendance: { findUnique: async ({ where }: any) => (where.id === 'a1' ? att : null) } };

  it('maps the attendance and reports findings with counts', async () => {
    const r = await checkAttendance(prisma, 'a1');
    expect(r?.findings.map((f) => f.ruleId)).toEqual(expect.arrayContaining(['abx-dx', 'qty-zero', 'icd-mismatch'].slice(0, 2)));
    expect(r!.counts.high).toBeGreaterThanOrEqual(1);
  });

  it('returns null for an unknown attendance', async () => {
    expect(await checkAttendance(prisma, 'nope')).toBeNull();
  });
});
