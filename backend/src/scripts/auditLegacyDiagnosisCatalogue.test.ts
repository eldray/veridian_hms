import { describe, expect, it } from 'vitest';
import { classifyDiagnosisMatch, diagnosisNameKey, normalizePlausibleIcd10Code } from './diagnosisCatalogueAuditHelpers';

describe('diagnosis catalogue audit helpers', () => {
  it('normalizes formatting without introducing clinical synonym matching', () => {
    expect(diagnosisNameKey(' Acute  Bronchiolitis ')).toBe('acutebronchiolitis');
    expect(diagnosisNameKey('Bronchitis')).not.toBe(diagnosisNameKey('Acute bronchitis'));
  });

  it.each(['D64.9', 'J21.9', 'N00', 'O03.87', 'a15'])('accepts plausible ICD-10 syntax: %s', code => {
    expect(normalizePlausibleIcd10Code(code)).not.toBeNull();
  });

  it.each(['ICD', '-', '.', '..', '<U>', 'A9', 'D57.1 .', 'not-a-code', ''])('rejects placeholder or malformed code: %s', code => {
    expect(normalizePlausibleIcd10Code(code)).toBeNull();
  });

  it('does not allow invalid legacy placeholders to produce code-only matches', () => {
    expect(normalizePlausibleIcd10Code('ICD')).toBeNull();
    expect(classifyDiagnosisMatch({ nameMatchCount: 0, validCodeMatchCount: 0, hasValidLegacyCode: false }))
      .toBe('invalid_or_missing_legacy_code');
  });

  it('keeps plausible code-only candidates explicitly unverified', () => {
    expect(classifyDiagnosisMatch({ nameMatchCount: 0, validCodeMatchCount: 1, hasValidLegacyCode: true }))
      .toBe('plausible_icd10_code_match_only_unverified');
  });

  it('prioritizes exact name matching and flags duplicate target names', () => {
    expect(classifyDiagnosisMatch({ nameMatchCount: 1, validCodeMatchCount: 0, hasValidLegacyCode: false }))
      .toBe('exact_name_match');
    expect(classifyDiagnosisMatch({ nameMatchCount: 2, validCodeMatchCount: 1, hasValidLegacyCode: true }))
      .toBe('ambiguous_duplicate_name_in_veridian');
  });

  it('keeps a valid-code diagnosis with no candidate in the missing category', () => {
    expect(classifyDiagnosisMatch({ nameMatchCount: 0, validCodeMatchCount: 0, hasValidLegacyCode: true }))
      .toBe('not_found_in_veridian');
  });
});
