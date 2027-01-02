import { describe, expect, it } from 'vitest';
import { suggestDiagnosisMatches } from '../src/migration/hospitalbooks/diagnosisFuzzy';

const targets = [
  { id: 'conj', name: 'Conjunctivitis, unspecified' },
  { id: 'hyp', name: 'Essential (primary) hypertension' },
  { id: 'mal', name: 'Malaria, unspecified' },
  { id: 'sev', name: 'Severe malaria' },
  { id: 'dm1', name: 'Type 1 diabetes mellitus' },
  { id: 'dm2', name: 'Type 2 diabetes mellitus' },
  { id: 'acu', name: 'Acute bronchitis' },
  { id: 'chr', name: 'Chronic bronchitis' },
  { id: 'typh', name: 'Typhoid fever' },
];

describe('spelling-tolerant diagnosis name suggestions', () => {
  it('catches misspellings as the spelling tier', () => {
    expect(suggestDiagnosisMatches('Conjuctivitis', targets).best).toMatchObject({ targetId: 'conj', tier: 'spelling' });
    expect(suggestDiagnosisMatches('Typhiod fever', targets).best).toMatchObject({ targetId: 'typh', tier: 'spelling' });
    expect(suggestDiagnosisMatches('MALARIA', targets).best).toMatchObject({ targetId: 'mal', tier: 'spelling' });
  });
  it('never offers a spelling-tier match when a meaning-changing qualifier differs', () => {
    const type2 = suggestDiagnosisMatches('Type 2 diabetes', targets).best;
    expect(type2?.targetId).toBe('dm2');
    const sev = suggestDiagnosisMatches('Severe malaria', targets).best;
    expect(sev?.targetId).toBe('sev');
    const chronicOnlyAcute = suggestDiagnosisMatches('Chronic cough bronchitis', targets).best;
    expect(chronicOnlyAcute?.tier).not.toBe('spelling');
  });
  it('does not equate acute and chronic', () => {
    const acute = suggestDiagnosisMatches('Acute bronchitis', targets).candidates.find(c => c.targetId === 'chr');
    expect(acute?.tier ?? 'none').not.toBe('spelling');
    expect(acute?.qualifierConflict ?? ['acute']).toContain('acute');
  });
  it('returns nothing for unrelated names', () => {
    expect(suggestDiagnosisMatches('Fractured femur', targets).best).toBeNull();
  });
});

import { parseCsv } from '../src/scripts/approveLegacyDiagnosisNames';
import { resolveLegacyDiagnosisMatch } from '../src/migration/hospitalbooks/diagnosisMapper';

describe('approval tooling', () => {
  it('parses quoted CSV cells', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n')).toEqual([{ a: 'x, y', b: 'say "hi"' }]);
  });
  it('still resolves nothing fuzzy automatically', () => {
    expect(resolveLegacyDiagnosisMatch('Conjuctivitis zzz', [{ id: '1', name: 'Conjunctivitis, unspecified', icdCode: 'H10.9' }])).toBeNull();
  });
});

describe('safety: opposite or different conditions are never typos', () => {
  const t = [
    { id: 'hypo', name: 'Hypoglycaemia, unspecified' },
    { id: 'hyper', name: 'Hyperglycaemia, unspecified' },
    { id: 'hypot', name: 'Hypotension, unspecified' },
    { id: 'endosis', name: 'Endometriosis, unspecified' },
    { id: 'footl', name: 'Diabetic foot ulcer (L)' },
    { id: 'vita', name: 'Vitamin A deficiency' },
    { id: 'implant', name: 'Family planning implant insertion' },
    { id: 'mal', name: 'Malaria, unspecified' },
  ];
  it('hyperglycaemia is not offered as hypoglycaemia', () => {
    expect(suggestDiagnosisMatches('HYPERGLYCAEMIA', t).best).toMatchObject({ targetId: 'hyper', tier: 'spelling' });
    expect(suggestDiagnosisMatches('HYPERGLYCAEMIA', t).candidates.find(c => c.targetId === 'hypo')).toBeUndefined();
  });
  it('hypertension is not offered as hypotension', () => {
    expect(suggestDiagnosisMatches('HYPERTENSION', t).candidates.find(c => c.targetId === 'hypot')).toBeUndefined();
  });
  it('endometritis is not endometriosis', () => {
    expect(suggestDiagnosisMatches('ENDOMETRITIS', t).candidates.find(c => c.targetId === 'endosis')).toBeUndefined();
  });
  it('left/right, vitamin letters and different methods stay out of the safe tiers', () => {
    expect(suggestDiagnosisMatches('DIABETIC FOOT ULCER (R)', t).best?.tier ?? 'none').toBe('possible');
    expect(suggestDiagnosisMatches('VITAMIN B DEFICIENCY', t).best?.tier ?? 'none').toBe('possible');
    expect(['possible', 'none']).toContain(suggestDiagnosisMatches('FAMILY PLANNING IUD INSERTION', t).best?.tier ?? 'none');
  });
  it('rule-out / suspected diagnoses are not treated as confirmed ones', () => {
    const r = suggestDiagnosisMatches('R/O MALARIA', t).best;
    expect(r?.tier).toBe('possible');
    expect(r?.qualifierConflict).toContain('suspected');
    expect(suggestDiagnosisMatches('?? Malaria', t).best?.tier).toBe('possible');
  });
  it('British and American spellings agree', () => {
    expect(suggestDiagnosisMatches('HAEMORRHOIDS', [{ id: 'h', name: 'Hemorrhoids, unspecified' }]).best?.tier).toBe('spelling');
  });
});

describe('owner-approved diagnosis names', () => {
  const live = [
    { id: 'm', name: 'Myalgia (Muscle pain)', icdCode: 'M79.1' },
    { id: 's', name: 'Other severe and complicated malaria due to Plasmodium falciparum', icdCode: 'B50.8' },
    { id: 'p', name: 'Supervision of normal pregnancy, unspecified', icdCode: 'Z34.9' },
    { id: 'u', name: 'Malaria, unspecified', icdCode: 'B54' },
  ];
  it('maps the owner-approved names regardless of legacy ICD or case', () => {
    expect(resolveLegacyDiagnosisMatch('MUSCULOSKELETAL PAIN', live)?.target.id).toBe('m');
    expect(resolveLegacyDiagnosisMatch('Malaria Severe', live)?.target.id).toBe('s');
    expect(resolveLegacyDiagnosisMatch('EARLY CYESIS', live)?.target.id).toBe('p');
  });
  it('maps HYPERTENSION to essential hypertension, never hypotension or ocular hypertension', () => {
    const t = [...live, { id: 'e', name: 'Essential (primary) hypertension', icdCode: 'I10' }, { id: 'o', name: 'Ocular hypertension', icdCode: 'H40.0' }];
    expect(resolveLegacyDiagnosisMatch('Hypertension', t)?.target.id).toBe('e');
  });
  it('does not turn severe malaria into plain malaria', () => {
    expect(resolveLegacyDiagnosisMatch('MALARIA SEVERE', live)?.target.id).not.toBe('u');
  });
});
