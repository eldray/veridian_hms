import { describe, expect, it } from 'vitest';
import medicines from '../src/data/nhismedicines.json';
import { DRUG, dCls, stem } from '../src/modules/clinicalRules/model';

describe('clinical rules drug-class table covers the seeded NHIS medicines', () => {
  it('has an entry for every seeded medicine stem', () => {
    const missing = Array.from(new Set((medicines as any[]).map((m) => stem(m.drugCode)))).filter((s) => !DRUG[s]);
    expect(missing).toEqual([]);
  });

  it('classifies the previously missed drugs the rules depend on', () => {
    const expected: Record<string, string> = {
      AMPICIIN1: 'abx', BENZYLIN1: 'abx', AMOARTGR1: 'malaria', ATENOLTA1: 'htn',
      GLICLATA1: 'dm', INSSOLIN1: 'dm', ESOMEPCA1: 'ppi', TINIDACA1: 'metro', MEBENDSU1: 'anthelm',
    };
    for (const [code, cls] of Object.entries(expected)) expect(dCls(code)).toBe(cls);
  });

  it('keeps drugs whose use is broader than the rule out of the diagnosis-matching classes', () => {
    // acetazolamide (glaucoma), terazosin (BPH), propranolol/verapamil (anxiety, arrhythmia) must not trip htn/diuretic checks
    for (const code of ['ACETAZIN1', 'TERAZOTA1', 'PROPRAIN1', 'VERAPATA1', 'SILSULCR1']) {
      expect(['other', 'skin']).toContain(dCls(code));
    }
  });
});
