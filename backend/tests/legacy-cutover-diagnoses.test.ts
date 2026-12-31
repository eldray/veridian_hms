import { describe, expect, it } from 'vitest';
import { normalizeCode, planDiagnoses, resolveLegacyDiagnosisMatch } from '../src/migration/hospitalbooks/diagnosisMapper';

// Invented data only.
const NOW = new Date('2026-12-25T12:00:00Z');
let n = 0;
const newId = () => `id-${++n}`;
const list = [
  { Diagnosis_ID: 1, Code: 'E14', Name: 'Malaria', Active: true },
  { Diagnosis_ID: 2, Code: ' I10 ', Name: 'Hypertension', Active: true },
  { Diagnosis_ID: 3, Code: '', Name: 'Unlisted thing', Active: true },
  { Diagnosis_ID: 4, Code: 'B54', Name: 'Malaria duplicate code', Active: true },
  { Diagnosis_ID: 5, Code: 'Z00', Name: 'Never used', Active: true },
];
const rows = [
  { ID: 10, Attendance_ID: 100, Diagnosis_ID: 1, Diagnosis_Dt: '2025-02-01T00:00:00Z', Create_Dt: '2025-02-01T09:00:00Z' },
  { ID: 11, Attendance_ID: 100, Diagnosis_ID: 2, Diagnosis_Dt: '2011-02-01T00:00:00Z', Create_Dt: '2025-02-01T09:05:00Z' },
  { ID: 12, Attendance_ID: 101, Diagnosis_ID: 3, Diagnosis_Dt: '2011-02-01T00:00:00Z', Create_Dt: '2025-03-01T09:00:00Z' },
  { ID: 13, Attendance_ID: 101, Diagnosis_ID: 4, Diagnosis_Dt: '2025-03-01T00:00:00Z', Create_Dt: '2025-03-01T09:00:00Z' },
  { ID: 14, Attendance_ID: 999, Diagnosis_ID: 1, Diagnosis_Dt: '2025-03-01T00:00:00Z', Create_Dt: '2025-03-01T09:00:00Z' },
  { ID: 15, Attendance_ID: 100, Diagnosis_ID: 77, Diagnosis_Dt: '2025-03-01T00:00:00Z', Create_Dt: '2025-03-01T09:00:00Z' },
];
const catalogue = [
  { id: 'dx-existing-i10', name: 'Hypertension', icdCode: 'I10' },
  { id: 'dx-malaria', name: 'Malaria, unspecified', icdCode: 'B54' },
  { id: 'dx-severe', name: 'Other severe and complicated malaria due to Plasmodium falciparum', icdCode: 'B50.8' },
  { id: 'dx-cerebral', name: 'Severe malaria with cerebral involvement', icdCode: 'B50.0' },
];
const base = {
  diagnosisList: list, attendanceDiagnoses: rows, primaryByAttendance: new Map([['100', '2']]),
  existingDiagnoses: catalogue, alreadyMappedCatalog: new Map<string, string>(), alreadyMappedRows: new Map<string, string>(),
  attendanceMap: new Map([['100', 'att-100'], ['101', 'att-101']]), attendanceDates: new Map([['att-100', new Date('2025-02-01T08:00:00Z')], ['att-101', new Date('2025-03-01T08:00:00Z')]]),
  systemUserId: 'sys', now: NOW, newId,
};

describe('legacy diagnosis planning', () => {
  it('normalizes codes', () => expect(normalizeCode(' b50 .9 ')).toBe('B50.9'));

  it('uses exact diagnosis names before codes and applies only approved malaria aliases', () => {
    const plan = planDiagnoses(base);
    expect(plan.summary).toMatchObject({ catalogUsed: 4, catalogCreate: 0, catalogMatched: 2, catalogNeedsReview: 2, exactNameMatched: 1, clinicalAliasMatched: 1 });
    expect(plan.catalog.find(c => c.sourceKey === '2')).toMatchObject({ action: 'matched_existing', targetId: 'dx-existing-i10', matchMethod: 'exact_name' });
    expect(plan.catalog.find(c => c.sourceKey === '1')).toMatchObject({ action: 'matched_existing', targetId: 'dx-malaria', code: 'B54', matchMethod: 'approved_clinical_alias' });
    expect(plan.catalog.find(c => c.sourceKey === '3')!.issues).toContain('diagnosis_requires_name_or_approved_alias_mapping');
    expect(plan.catalog.find(c => c.sourceKey === '4')!.issues).toContain('diagnosis_requires_name_or_approved_alias_mapping');
    expect(plan.catalog.find(c => c.sourceKey === '5')).toBeUndefined();
  });

  it('keeps ordinary malaria separate from severe/complicated and cerebral malaria', () => {
    expect(resolveLegacyDiagnosisMatch('normal malaria', catalogue)?.target.id).toBe('dx-malaria');
    expect(resolveLegacyDiagnosisMatch('uncomplicated malaria', catalogue)?.target.id).toBe('dx-malaria');
    expect(resolveLegacyDiagnosisMatch('severe malaria', catalogue)?.target.id).toBe('dx-severe');
    expect(resolveLegacyDiagnosisMatch('complicated malaria', catalogue)?.target.id).toBe('dx-severe');
    expect(resolveLegacyDiagnosisMatch('severe complicated malaria', catalogue)?.target.id).toBe('dx-severe');
    expect(resolveLegacyDiagnosisMatch('cerebral malaria', catalogue)?.target.id).toBe('dx-cerebral');
  });

  it('does not match a different diagnosis by ICD code alone', () => {
    expect(resolveLegacyDiagnosisMatch('Malaria duplicate code', catalogue)).toBeNull();
  });

  it('resolves approved aliases by canonical diagnosis name even when ICD codes differ', () => {
    const canonicalByName = [{ id: 'dx-malaria-name', name: 'Malaria, unspecified', icdCode: 'LOCAL-CODE' }];
    expect(resolveLegacyDiagnosisMatch('normal malaria', canonicalByName)?.target.id).toBe('dx-malaria-name');
    expect(resolveLegacyDiagnosisMatch('normal malaria', [{ id: 'dx-code-only', name: 'Different diagnosis', icdCode: 'B54' }])).toBeNull();
  });

  it('does not resolve an exact name when Veridian contains duplicate target names', () => {
    const duplicates = [...catalogue, { id: 'dx-duplicate', name: 'Hypertension', icdCode: 'I10.0' }];
    expect(resolveLegacyDiagnosisMatch('Hypertension', duplicates)).toBeNull();
  });

  it('marks the visit main diagnosis primary, otherwise the first mapped one, and the rest additional', () => {
    const plan = planDiagnoses(base);
    const type = (k: string) => plan.rows.find(r => r.sourceKey === k)!.data!.diagnosisType;
    expect(type('11')).toBe('primary');
    expect(type('10')).toBe('additional');
    expect(plan.rows.find(r => r.sourceKey === '11')!.issues).toContain('implausible_diagnosis_date');
    expect(plan.rows.find(r => r.sourceKey === '11')!.data!.date).toEqual(new Date('2025-02-01T08:00:00Z'));
    expect(plan.rows.find(r => r.sourceKey === '12')!.data).toBeNull();
    expect(plan.rows.find(r => r.sourceKey === '13')!.data).toBeNull();
  });

  it('repairs implausible dates, skips unknown visits or unmapped diagnoses, and is idempotent', () => {
    const plan = planDiagnoses(base);
    expect(plan.rows.find(r => r.sourceKey === '14')!.issues).toEqual(['attendance_not_imported']);
    expect(plan.rows.find(r => r.sourceKey === '15')!.issues).toEqual(['diagnosis_not_in_approved_catalogue_mapping']);
    expect(plan.summary).toMatchObject({ create: 2, skipped: 4 });
    const again = planDiagnoses({ ...base, alreadyMappedRows: new Map(rows.map(r => [String(r.ID), 'x'])) });
    expect(again.summary.create).toBe(0);
  });

  it('maps reviewed HospitalBooks labels to canonical Veridian diagnoses and ignores legacy codes', () => {
    const expanded = [
      ...catalogue,
      { id: 'dx-scorpion', name: 'Scorpion sting', icdCode: 'T63.2' },
      { id: 'dx-tonsillitis', name: 'Acute tonsillitis, unspecified', icdCode: 'J03.9' },
      { id: 'dx-allergic-conjunctivitis', name: 'Acute atopic conjunctivitis', icdCode: 'H10.1' },
      { id: 'dx-spontaneous-abortion', name: 'Spontaneous abortion without complication', icdCode: 'O03.9' },
      { id: 'dx-shock', name: 'Shock, unspecified', icdCode: 'R57.9' },
    ];
    expect(resolveLegacyDiagnosisMatch('SCORPION STING', expanded)?.target.icdCode).toBe('T63.2');
    expect(resolveLegacyDiagnosisMatch('TONSILITIS', expanded)?.target.icdCode).toBe('J03.9');
    expect(resolveLegacyDiagnosisMatch('ALLERGIC CONJUNCTIVITIS', expanded)?.target.icdCode).toBe('H10.1');
    expect(resolveLegacyDiagnosisMatch('SPONTANEOUS ABORTION', expanded)?.target.icdCode).toBe('O03.9');
    expect(resolveLegacyDiagnosisMatch('SHOCK > 12 YEARS', expanded)?.target.icdCode).toBe('R57.9');
  });

  it('does not guess a diabetes subtype or treat service/procedure labels as diagnoses', () => {
    const expanded = [
      ...catalogue,
      { id: 'dx-type1', name: 'Type 1 diabetes mellitus without complications', icdCode: 'E10.9' },
      { id: 'dx-type2', name: 'Type 2 diabetes mellitus without complications', icdCode: 'E11.9' },
      { id: 'dx-unspecified', name: 'Unspecified diabetes mellitus', icdCode: 'E14.9' },
    ];
    expect(resolveLegacyDiagnosisMatch('DIABETES', expanded)).toBeNull();
    expect(resolveLegacyDiagnosisMatch('MVA/EOU', expanded)).toBeNull();
    expect(resolveLegacyDiagnosisMatch('ANTENATAL CARE', expanded)).toBeNull();
  });

  it('maps additional verified legacy labels to the WHO-coded Veridian targets', () => {
    const expanded = [
      ...catalogue,
      { id: 'dx-eyelid-abscess', name: 'Hordeolum (Stye)', icdCode: 'H00.0' },
      { id: 'dx-retinopathy', name: 'Retinopathy, unspecified', icdCode: 'H35.9' },
      { id: 'dx-heart-disease', name: 'Heart disease, unspecified', icdCode: 'I51.9' },
      { id: 'dx-anorexia', name: 'Anorexia', icdCode: 'R63.0' },
      { id: 'dx-hpylori', name: 'Helicobacter pylori intestinal infection', icdCode: 'A04.8' },
      { id: 'dx-impacted-teeth', name: 'Embedded teeth', icdCode: 'K01.0' },
    ];
    expect(resolveLegacyDiagnosisMatch('EYELID ABCESS', expanded)?.target.icdCode).toBe('H00.0');
    expect(resolveLegacyDiagnosisMatch('RETINOPATHY', expanded)?.target.icdCode).toBe('H35.9');
    expect(resolveLegacyDiagnosisMatch('HEART DISEASE > 12 YEARS', expanded)?.target.icdCode).toBe('I51.9');
    expect(resolveLegacyDiagnosisMatch('ANOREXIA', expanded)?.target.icdCode).toBe('R63.0');
    expect(resolveLegacyDiagnosisMatch('HELICOBACTER INFECTION', expanded)?.target.icdCode).toBe('A04.8');
    expect(resolveLegacyDiagnosisMatch('EMBEDDED/IMPACED TEETH (WITH SYMPTOMS)', expanded)?.target.icdCode).toBe('K01.0');
  });

  it('maps unspecified pyelonephritis to WHO N12 rather than assuming an acute episode', () => {
    const expanded = [...catalogue, { id: 'dx-pyelonephritis', name: 'Pyelonephritis, unspecified', icdCode: 'N12' }];
    expect(resolveLegacyDiagnosisMatch('PYELONEPHRITIS', expanded)?.target.icdCode).toBe('N12');
  });

  it('maps generic enteritis, gingivitis, minor laceration and pregnancy pneumonia to WHO categories', () => {
    const expanded = [
      ...catalogue,
      { id: 'dx-enteritis', name: 'Enteritis, unspecified origin', icdCode: 'A09.9' },
      { id: 'dx-gingivitis', name: 'Chronic gingivitis', icdCode: 'K05.1' },
      { id: 'dx-laceration', name: 'Open wound of unspecified body region', icdCode: 'T14.1' },
      { id: 'dx-stress', name: 'Stress, not elsewhere classified', icdCode: 'Z73.3' },
      { id: 'dx-preg-pneumonia', name: 'Respiratory diseases complicating pregnancy, childbirth and the puerperium', icdCode: 'O99.5' },
      { id: 'dx-pyoderma', name: 'Pyoderma', icdCode: 'L08.0' },
      { id: 'dx-local-skin-infection', name: 'Local infection of skin and subcutaneous tissue, unspecified', icdCode: 'L08.9' },
    ];
    expect(resolveLegacyDiagnosisMatch('ENTERITIS', expanded)?.target.icdCode).toBe('A09.9');
    expect(resolveLegacyDiagnosisMatch('GINGINVITIS', expanded)?.target.icdCode).toBe('K05.1');
    expect(resolveLegacyDiagnosisMatch('MINOR LACERATION', expanded)?.target.icdCode).toBe('T14.1');
    expect(resolveLegacyDiagnosisMatch('STRESS', expanded)?.target.icdCode).toBe('Z73.3');
    expect(resolveLegacyDiagnosisMatch('PNEUMONIA IN PREGNANCY', expanded)?.target.icdCode).toBe('O99.5');
    expect(resolveLegacyDiagnosisMatch('SKIN SEPSIS', expanded)?.target.icdCode).toBe('L08.0');
    expect(resolveLegacyDiagnosisMatch('SEPTIC WOUND ON RIGHT TOE', expanded)?.target.icdCode).toBe('L08.9');
  });


  it('maps unspecified legacy food poisoning to the WHO bacterial foodborne intoxication category', () => {
    const expanded = [...catalogue, { id: 'dx-foodborne', name: 'Foodborne bacterial intoxication, unspecified', icdCode: 'A05.9' }];
    expect(resolveLegacyDiagnosisMatch('FOOD POISONING', expanded)?.target.icdCode).toBe('A05.9');
  });

  it('maps periodontitis NOS to the WHO periodontitis category, not generic periodontal disease', () => {
    const expanded = [...catalogue, { id: 'dx-periodontitis', name: 'Chronic periodontitis', icdCode: 'K05.3' }];
    expect(resolveLegacyDiagnosisMatch('PERIODONTITIS', expanded)?.target.icdCode).toBe('K05.3');
  });


  it('maps reviewed pseudocyesis and folliculitis labels to verified WHO catalogue diagnoses', () => {
    const expanded = [
      ...catalogue,
      { id: 'dx-pseudocyesis', name: 'Pseudocyesis', icdCode: 'F45.8' },
      { id: 'dx-folliculitis', name: 'Folliculitis, unspecified', icdCode: 'L73.9' },
    ];
    expect(resolveLegacyDiagnosisMatch('Pseudocyesis', expanded)?.target.icdCode).toBe('F45.8');
    expect(resolveLegacyDiagnosisMatch('FOLLICULITIS', expanded)?.target.icdCode).toBe('L73.9');
  });

  it('keeps clinically ambiguous live-only labels unresolved rather than guessing', () => {
    const expanded = [
      ...catalogue,
      { id: 'dx-pseudocyesis', name: 'Pseudocyesis', icdCode: 'F45.8' },
      { id: 'dx-folliculitis', name: 'Folliculitis, unspecified', icdCode: 'L73.9' },
    ];
    for (const name of [
      'PRETERM LABOR.', 'DIABETES', 'DIABETIC FOOT ULCER (L)', 'HYPOGLYCAEMIC COMA',
      'DRUG COMA', 'DRUG RESISTANT MALARIA', 'ACUTE EYE INFECTION',
      'TRAUMATIC CONJUCTIVITIES', 'TUMOR OF SALIVERY GLANDS',
      'VARIOUS COMPLICATION IN PREGNANCY', 'FOOD POISONING',
    ]) expect(resolveLegacyDiagnosisMatch(name, expanded)).toBeNull();
  });

});

describe('inactive entries for unmatched used diagnoses (opt-in)', () => {
  const unmatchedBase = {
    ...base,
    diagnosisList: [
      { Diagnosis_ID: 21, Code: 'ZZZ', Name: 'Rare thing', Active: true },
      { Diagnosis_ID: 22, Code: 'YYY', Name: 'RARE  THING', Active: true },
      { Diagnosis_ID: 23, Code: '', Name: '<UNKNOWN>', Active: true },
    ],
    attendanceDiagnoses: [
      { ID: 90, Attendance_ID: 100, Diagnosis_ID: 21, Diagnosis_Dt: '2025-02-01T00:00:00Z', Create_Dt: '2025-02-01T09:00:00Z' },
      { ID: 91, Attendance_ID: 100, Diagnosis_ID: 22, Diagnosis_Dt: '2025-02-01T00:00:00Z', Create_Dt: '2025-02-01T09:00:00Z' },
      { ID: 92, Attendance_ID: 100, Diagnosis_ID: 23, Diagnosis_Dt: '2025-02-01T00:00:00Z', Create_Dt: '2025-02-01T09:00:00Z' },
    ],
    primaryByAttendance: new Map<string, string>(),
  };
  it('holds unmatched diagnoses for review by default', () => {
    const plan = planDiagnoses(unmatchedBase);
    expect(plan.summary.catalogCreate).toBe(0);
    expect(plan.summary.catalogNeedsReview).toBe(3);
  });
  it('adds one inactive, untrusted-ICD entry per distinct name and never for the Unknown placeholder', () => {
    const plan = planDiagnoses({ ...unmatchedBase, createInactiveForUnmatched: true });
    const created = plan.catalog.filter(c => c.action === 'create');
    expect(created).toHaveLength(1);
    expect(created[0].data).toMatchObject({ isActive: false, isCurated: false, icdCode: 'UNVERIFIED-21' });
    expect(plan.catalog.find(c => c.sourceKey === '22')?.targetId).toBe(created[0].targetId);
    expect(plan.catalog.find(c => c.sourceKey === '23')?.action).toBe('needs_review');
    expect(plan.rows.filter(r => r.data).map(r => r.data!.diagnosisId)).toEqual([created[0].targetId, created[0].targetId]);
  });
});
