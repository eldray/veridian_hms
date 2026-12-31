import { describe, expect, it } from 'vitest';
import { buildDiagnosisClinicalReviewRegister, classifyDiagnosisMatch, diagnosisNameKey, normalizePlausibleIcd10Code } from './diagnosisCatalogueAuditHelpers';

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

  it('does not match a diagnosis by ICD-10 code when the name is different', () => {
    expect(classifyDiagnosisMatch({ nameMatchCount: 0, validCodeMatchCount: 1, hasValidLegacyCode: true }))
      .toBe('not_found_in_veridian');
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

describe('diagnosis clinical review register', () => {
  const candidate = { id: 'target-1', name: 'Malaria, unspecified', icdCode: 'B54', isActive: true, isCurated: true };
  const base = {
    legacyDiagnosisId: '376',
    legacyName: 'MALARIA',
    legacyIcdCode: 'B54',
    normalizedLegacyIcdCode: 'B54',
    attendanceDiagnosisUsageCount: 12,
    primaryAttendanceUsageCount: 0,
    usedInAttendance: true,
    isUnknownPlaceholder: false,
    classification: 'plausible_icd10_code_match_only_unverified',
    exactNameCandidates: [],
    plausibleCodeCandidatesUnverified: [candidate],
    nameMatchCodeDisagreements: [],
  };

  it('keeps all non-placeholder rows pending and prioritizes used diagnoses', () => {
    const register = buildDiagnosisClinicalReviewRegister([
      { ...base, legacyDiagnosisId: '376' },
      { ...base, legacyDiagnosisId: '377', usedInAttendance: false, attendanceDiagnosisUsageCount: 0 },
      { ...base, legacyDiagnosisId: '1', legacyName: '<UNKNOWN>', isUnknownPlaceholder: true },
    ]);
    expect(register.totalRows).toBe(2);
    expect(register.usedRows).toBe(1);
    expect(register.unusedRows).toBe(1);
    expect(register.excludedUnknownPlaceholderRows).toBe(1);
    expect(register.rows[0].legacyDiagnosisId).toBe('376');
    expect(register.rows.every(row => row.reviewStatus === 'pending_clinical_review')).toBe(true);
    expect(register.rows.every(row => row.reviewerDecision === null)).toBe(true);
  });

  it('keeps code disagreements from changing name-based match decisions and flags uncurated name candidates', () => {
    const register = buildDiagnosisClinicalReviewRegister([{
      ...base,
      classification: 'exact_name_match',
      exactNameCandidates: [{ ...candidate, isCurated: false }],
      nameMatchCodeDisagreements: [{ id: 'target-1', name: 'Malaria, unspecified', legacyCode: 'B54', veridianCode: 'B50.9' }],
    }]);
    expect(register.rows[0].reviewReason).toBe('uncurated_target');
    expect(register.rows[0].reviewStatus).toBe('pending_clinical_review');
    expect(register.rows[0].proposedVeridianDiagnosisId).toBeNull();
  });
});
