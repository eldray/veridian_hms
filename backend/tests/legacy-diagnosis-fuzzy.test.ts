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
