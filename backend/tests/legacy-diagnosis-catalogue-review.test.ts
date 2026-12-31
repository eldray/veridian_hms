import { describe, expect, it } from 'vitest';
import { legacyDiagnosisReviewDecisions } from '../src/scripts/legacyDiagnosisCatalogueReviewDecisions';
import { buildLegacyDiagnosisCatalogueReview } from '../src/scripts/reviewLegacyDiagnosisCatalogue';

const audit = {
  generatedAt: '2026-12-30T22:45:56.043Z',
  summary: { runKey: 'hospitalbooks-recopy-2026-12-17', targetDiagnosisCount: 747 },
  entries: [
    { legacyDiagnosisId: '1923', legacyName: 'Acute appendicitis, peritonitis', legacyIcdCode: 'K35.3', attendanceDiagnosisUsageCount: 0, primaryAttendanceUsageCount: 0, classification: 'not_found_in_veridian' },
    { legacyDiagnosisId: '298', legacyName: 'ASCORBIC ACID DEFICIENCY (SCURVY) <12YRS', legacyIcdCode: 'E54.4', attendanceDiagnosisUsageCount: 0, primaryAttendanceUsageCount: 0, classification: 'not_found_in_veridian' },
    { legacyDiagnosisId: '852', legacyName: 'FAMILY PLANNING IUD INSERTION', legacyIcdCode: 'Z30.430', attendanceDiagnosisUsageCount: 0, primaryAttendanceUsageCount: 1, classification: 'not_found_in_veridian' },
    { legacyDiagnosisId: '990', legacyName: 'FOREIGN BODY', legacyIcdCode: 'T 15.0', attendanceDiagnosisUsageCount: 0, primaryAttendanceUsageCount: 0, classification: 'not_found_in_veridian' },
  ],
};

describe('legacy diagnosis catalogue review register', () => {
  it('covers every one of the 105 missing source IDs exactly once', () => {
    const ids = legacyDiagnosisReviewDecisions.flatMap(row => row.ids);
    expect(ids).toHaveLength(105);
    expect(new Set(ids).size).toBe(105);
  });

  it('uses WHO code descriptions and never treats a code already in the seed as a name match', () => {
    const report = buildLegacyDiagnosisCatalogueReview({
      audit,
      seedCatalogue: [
        { name: 'Vitamin C deficiency (Scurvy)', icdCode: 'E54' },
      ],
      whoCatalogue: [['K35.3', 'Acute appendicitis with localized peritonitis'], ['E54', 'Ascorbic acid deficiency'], ['Z30.1', 'Insertion of (intrauterine) contraceptive device']],
    });
    const appendicitis = report.rows.find(row => row.legacyDiagnosisId === '1923')!;
    expect(appendicitis.proposedIcd10Codes[0].whoDescription).toBe('Acute appendicitis with localized peritonitis');
    expect(appendicitis.decisionStatus).toBe('candidate_add_after_clinical_approval');
    const scurvy = report.rows.find(row => row.legacyDiagnosisId === '298')!;
    // Name-first policy: the same ICD code in the seed does not make the diagnosis a match.
    expect(scurvy.decisionStatus).toBe('candidate_add_after_clinical_approval');
    expect(scurvy.proposedIcd10Codes[0].usedForNameMatching).toBe(false);
  });

  it('keeps service and ambiguous rows out of disease-catalogue insertion', () => {
    const report = buildLegacyDiagnosisCatalogueReview({
      audit,
      seedCatalogue: [],
      whoCatalogue: [['K35.3', 'Acute appendicitis with localized peritonitis'], ['Z30.1', 'Insertion of (intrauterine) contraceptive device']],
    });
    expect(report.rows.find(row => row.legacyDiagnosisId === '852')?.decisionStatus).toBe('not_diagnosis');
    expect(report.rows.find(row => row.legacyDiagnosisId === '990')?.decisionStatus).toBe('needs_clinical_clarification');
    expect(report.rows.every(row => !row.approvedForCatalogueInsert && !row.approvedForHistoricalMapping)).toBe(true);
    expect(report.status).toBe('review_only_no_catalogue_or_database_writes');
  });

  it('reports the live database versus seed catalogue count discrepancy', () => {
    const report = buildLegacyDiagnosisCatalogueReview({
      audit,
      seedCatalogue: [],
      whoCatalogue: [],
    });
    expect(report.summary.runtimeTargetDiagnosisCountAtAudit).toBe(747);
    expect(report.summary.runtimeVsSeedDifference).toBe(747);
    expect(report.summary.runtimeCountReconciliation).toBe('unreconciled_runtime_database_has_different_count_than_seed_file');
  });
});
