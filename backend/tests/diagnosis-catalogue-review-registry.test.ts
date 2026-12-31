import { describe, expect, it } from 'vitest';
import {
  DIAGNOSIS_CATALOGUE_REVIEW_DECISIONS,
  validateDiagnosisCatalogueReviewRegistry,
} from '../src/scripts/diagnosisCatalogueReviewRegistry';

describe('diagnosis catalogue correction review registry', () => {
  it('has unique, complete review decisions', () => {
    expect(validateDiagnosisCatalogueReviewRegistry()).toEqual([]);
  });

  it('never authorizes automatic application or bypasses clinical approval', () => {
    expect(DIAGNOSIS_CATALOGUE_REVIEW_DECISIONS.length).toBeGreaterThan(20);
    expect(DIAGNOSIS_CATALOGUE_REVIEW_DECISIONS.every(row => row.automaticApply === false)).toBe(true);
    expect(DIAGNOSIS_CATALOGUE_REVIEW_DECISIONS.every(row => row.clinicalApprovalRequired === true)).toBe(true);
  });

  it('keeps clinically distinct anorexia concepts separate', () => {
    const row = DIAGNOSIS_CATALOGUE_REVIEW_DECISIONS.find(item => item.normalizedName === 'anorexia');
    expect(row).toMatchObject({
      status: 'keep_distinct',
      canonicalCode: 'R63.0',
      proposedCode: 'F50.0',
      proposedName: 'Anorexia nervosa',
    });
  });

  it('does not auto-select a diabetes subtype or a shock diagnosis', () => {
    for (const name of ['diabetes', 'shock12years']) {
      const row = DIAGNOSIS_CATALOGUE_REVIEW_DECISIONS.find(item => item.normalizedName === name);
      expect(row?.status).toBe('needs_clinical_review');
      expect(row?.automaticApply).toBe(false);
    }
  });

  it('keeps encounter and procedure labels out of the disease diagnosis catalogue', () => {
    const nonDiagnoses = DIAGNOSIS_CATALOGUE_REVIEW_DECISIONS.filter(row => row.status === 'exclude_non_diagnosis');
    expect(nonDiagnoses.length).toBeGreaterThanOrEqual(8);
    expect(nonDiagnoses.every(row => row.automaticApply === false)).toBe(true);
  });

  it('preserves canonical mappings while requiring historical-reference review before deactivation', () => {
    const asthma = DIAGNOSIS_CATALOGUE_REVIEW_DECISIONS.find(row => row.normalizedName === 'asthma');
    const scorpion = DIAGNOSIS_CATALOGUE_REVIEW_DECISIONS.find(row => row.normalizedName === 'scorpionsting');
    expect(asthma?.canonicalCode).toBe('J45');
    expect(scorpion?.canonicalCode).toBe('T63.2');
    expect(asthma?.rationale).toContain('historical-link assessment');
    expect(scorpion?.rationale).toContain('historical references');
  });
});
