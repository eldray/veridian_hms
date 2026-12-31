/**
 * Reviewed, non-executable diagnosis-catalogue correction registry.
 *
 * This file records decisions/proposals from the 2026-12-31 live-vs-seed
 * reconciliation. It is deliberately NOT imported by a seeder or migration
 * writer. Every item is a review instruction only; no live Diagnosis row,
 * historical attendance reference, or seed catalogue row is changed.
 *
 * Match records by normalized name + source ICD value, never by row position.
 * HospitalBooks/live legacy codes are evidence only and are not trusted as
 * authoritative ICD-10 assignments.
 */

export type DiagnosisCatalogueReviewStatus =
  | 'retain_canonical'
  | 'keep_distinct'
  | 'rename_for_clinical_clarity'
  | 'candidate_code_correction'
  | 'needs_clinical_review'
  | 'exclude_non_diagnosis';

export interface DiagnosisCatalogueReviewDecision {
  normalizedName: string;
  sourceCodes: string[];
  status: DiagnosisCatalogueReviewStatus;
  canonicalCode?: string;
  canonicalName?: string;
  proposedCode?: string;
  proposedName?: string;
  rationale: string;
  clinicalApprovalRequired: true;
  automaticApply: false;
}

const decision = (
  item: Omit<DiagnosisCatalogueReviewDecision, 'clinicalApprovalRequired' | 'automaticApply'>,
): DiagnosisCatalogueReviewDecision => ({
  ...item,
  clinicalApprovalRequired: true,
  automaticApply: false,
});

export const DIAGNOSIS_CATALOGUE_REVIEW_DECISIONS: DiagnosisCatalogueReviewDecision[] = [
  // Same-name / different-code conflicts. Curated seed records are preferred
  // where they are clinically appropriate, but live extras are not deleted.
  decision({ normalizedName: 'asthma', sourceCodes: ['I45.9', 'J45'], status: 'retain_canonical', canonicalCode: 'J45', rationale: 'J45 is the asthma category in the canonical catalogue. I45.9 belongs to a different clinical code family; retain its row for reference review and historical-link assessment before deactivation.' }),
  decision({ normalizedName: 'allergicrhinitis', sourceCodes: ['J30', 'J30.9'], status: 'needs_clinical_review', canonicalCode: 'J30', rationale: 'The curated J30 entry is canonical. J30.9 is a more specific unspecified subtype and must be checked against the adopted WHO ICD-10 release and local coding convention before consolidation.' }),
  decision({ normalizedName: 'nephroticsyndrome', sourceCodes: ['N04', 'N04.9'], status: 'retain_canonical', canonicalCode: 'N04.9', rationale: 'Retain the curated N04.9 record. Review the broader N04 live row for historical references before considering deactivation.' }),
  decision({ normalizedName: 'scorpionsting', sourceCodes: ['T63.2', 'W52'], status: 'retain_canonical', canonicalCode: 'T63.2', rationale: 'T63.2 represents toxic effect of scorpion venom. W52 is not the appropriate scorpion-sting diagnosis code; preserve the extra row until historical references are reconciled.' }),
  decision({ normalizedName: 'hypertensiveretinopathy', sourceCodes: ['H35.0', 'H35.03'], status: 'needs_clinical_review', canonicalCode: 'H35.0', rationale: 'Keep the curated WHO-category entry pending verification of whether H35.03 belongs to the coding edition in use and whether the additional specificity is clinically supported.' }),
  decision({ normalizedName: 'acutemastoiditis', sourceCodes: ['H70.0', 'H70.009'], status: 'needs_clinical_review', canonicalCode: 'H70.0', rationale: 'The curated H70.0 entry is the current canonical record. Verify H70.009 against the adopted coding edition before consolidating.' }),
  decision({ normalizedName: 'anorexia', sourceCodes: ['F50.0', 'R63.0'], status: 'keep_distinct', canonicalCode: 'R63.0', canonicalName: 'Anorexia (loss of appetite)', proposedCode: 'F50.0', proposedName: 'Anorexia nervosa', rationale: 'These are different clinical concepts: symptom/loss of appetite versus anorexia nervosa. Keep both and make the displayed names explicit.' }),
  decision({ normalizedName: 'cystitisunspecified', sourceCodes: ['N30.0', 'N30.9'], status: 'rename_for_clinical_clarity', rationale: 'The two curated rows have the same display name but different meanings. Rename N30.0 to Acute cystitis and retain N30.9 as Cystitis, unspecified. Confirm exact WHO edition descriptions before editing the seed.' }),
  decision({ normalizedName: 'shock12years', sourceCodes: ['R57.0', 'R58'], status: 'needs_clinical_review', rationale: 'R57.0 specifies cardiogenic shock; R58 describes haemorrhage, not shock. The generic source label does not justify either code. Do not auto-map.' }),
  decision({ normalizedName: 'allergicconjunctivitis', sourceCodes: ['A13', 'H16.2'], status: 'needs_clinical_review', canonicalCode: 'H10.1', rationale: 'The existing canonical mapper points to H10.1 for allergic conjunctivitis. Both live codes need code-edition verification; preserve records until historical use is checked.' }),
  decision({ normalizedName: 'diabetes', sourceCodes: ['E10', 'E14'], status: 'needs_clinical_review', rationale: 'E10 denotes type 1 diabetes and E14 unspecified diabetes in WHO ICD-10. The generic label does not establish subtype; do not merge or select one without source clinical evidence.' }),

  // Clear-looking code/name mismatches from the live-only list. These are
  // candidates only: the source diagnosis must still be confirmed clinically.
  decision({ normalizedName: 'bronchiolitis', sourceCodes: ['L21.9'], status: 'candidate_code_correction', proposedCode: 'J21.9', proposedName: 'Acute bronchiolitis, unspecified', rationale: 'L21.9 is not a bronchiolitis code. J21.9 is a candidate only if the intended diagnosis is acute bronchiolitis.' }),
  decision({ normalizedName: 'carbuncles', sourceCodes: ['.'], status: 'candidate_code_correction', proposedCode: 'L02.9', proposedName: 'Cutaneous abscess, furuncle and carbuncle, unspecified', rationale: 'The current code is invalid. L02.9 is a broad candidate; use a more specific site code if the clinical record supports it.' }),
  decision({ normalizedName: 'conjuctivitis', sourceCodes: ['A2'], status: 'candidate_code_correction', proposedCode: 'H10.9', proposedName: 'Conjunctivitis, unspecified', rationale: 'Correct the spelling in the display name. H10.9 is appropriate only if the record does not specify a conjunctivitis subtype.' }),
  decision({ normalizedName: 'deepveinthrombosisdvt', sourceCodes: ['182.402'], status: 'needs_clinical_review', rationale: 'The supplied code is malformed. DVT coding depends on the affected vein/site and acuity; select an appropriate I82 code only after reviewing the clinical documentation.' }),
  decision({ normalizedName: 'epiglottitis', sourceCodes: ['J89.9'], status: 'candidate_code_correction', proposedCode: 'J05.1', proposedName: 'Acute epiglottitis', rationale: 'J89.9 is not the epiglottitis code. J05.1 is a candidate if acute epiglottitis is intended.' }),
  decision({ normalizedName: 'excessivevomitinginpregnancy', sourceCodes: ['21'], status: 'candidate_code_correction', proposedCode: 'O21.9', proposedName: 'Vomiting of pregnancy, unspecified', rationale: 'The existing code is invalid. O21.9 is a candidate when no more specific pregnancy-vomiting diagnosis is documented.' }),
  decision({ normalizedName: 'herpeszoster', sourceCodes: ['A8'], status: 'candidate_code_correction', proposedCode: 'B02.9', proposedName: 'Zoster without complication', rationale: 'A8 is not the herpes-zoster code. B02.9 is a candidate when no complication or site-specific manifestation is documented.' }),
  decision({ normalizedName: 'otitisexterna', sourceCodes: ['H66.6'], status: 'candidate_code_correction', proposedCode: 'H60.9', proposedName: 'Otitis externa, unspecified', rationale: 'H66.6 is in the otitis media code family. H60.9 is a candidate if the external-ear infection is unspecified.' }),
  decision({ normalizedName: 'shigelosis', sourceCodes: ['I03.9'], status: 'candidate_code_correction', proposedCode: 'A03.9', proposedName: 'Shigellosis, unspecified', rationale: 'I03.9 is not a shigellosis code. A03.9 is a candidate when the Shigella species/type is unspecified.' }),
  decision({ normalizedName: 'tonsilitis', sourceCodes: [','], status: 'needs_clinical_review', proposedCode: 'J03.9', proposedName: 'Acute tonsillitis, unspecified', rationale: 'The current code is invalid. J03.9 applies to acute tonsillitis; confirm that the source means acute rather than chronic or unspecified tonsillitis.' }),
  decision({ normalizedName: 'uterinefibroids', sourceCodes: ['N/A'], status: 'candidate_code_correction', proposedCode: 'D25.9', proposedName: 'Leiomyoma of uterus, unspecified', rationale: 'The current code is missing. D25.9 is a candidate when the fibroid site is not specified.' }),
  decision({ normalizedName: 'viralhepatitisacute', sourceCodes: ['B19.9'], status: 'candidate_code_correction', proposedCode: 'B17.9', proposedName: 'Acute viral hepatitis, unspecified', rationale: 'B19.9 is for unspecified viral hepatitis, not specifically acute hepatitis. B17.9 is a candidate if acute viral hepatitis is documented and the type is unspecified.' }),
  decision({ normalizedName: 'spontaneousabortion', sourceCodes: ['O04'], status: 'candidate_code_correction', proposedCode: 'O03.9', proposedName: 'Spontaneous abortion, unspecified', rationale: 'O04 describes medical abortion; O03 is the spontaneous-abortion category. Use O03.9 only if no further complication detail is documented.' }),
  decision({ normalizedName: 'osteitisosteomyelitis', sourceCodes: ['K10.2'], status: 'needs_clinical_review', proposedCode: 'M86.9', proposedName: 'Osteomyelitis, unspecified', rationale: 'K10.2 concerns inflammatory conditions of jaws. M86.9 is a candidate only if the intended diagnosis is osteomyelitis at a non-jaw site; osteitis and osteomyelitis should not be collapsed without context.' }),
  decision({ normalizedName: 'periodontitis', sourceCodes: ['K05.30'], status: 'retain_canonical', canonicalCode: 'K05.3', rationale: 'The canonical Veridian entry is K05.3. Keep the canonical value and review the live K05.30 record for coding-edition compatibility and historical references.' }),

  // Entries which are not disease diagnoses and must not be added as such.
  decision({ normalizedName: 'detentionforobservationandtreatmentadult', sourceCodes: ['ZOOM02A'], status: 'exclude_non_diagnosis', rationale: 'Detention for observation/treatment is an encounter/tariff classification, not a disease diagnosis. It belongs in the relevant detention/G-DRG workflow.' }),
  decision({ normalizedName: 'detentionforobservationandtreatmentchild', sourceCodes: ['ZOOM02C'], status: 'exclude_non_diagnosis', rationale: 'Detention for observation/treatment is an encounter/tariff classification, not a disease diagnosis. It belongs in the relevant detention/G-DRG workflow.' }),
  decision({ normalizedName: 'incisionanddrainageingynaecologycases', sourceCodes: ['-'], status: 'exclude_non_diagnosis', rationale: 'Incision and drainage is a procedure, not a disease diagnosis.' }),
  decision({ normalizedName: 'familyplanninggeneralcounselling', sourceCodes: ['Z30.09'], status: 'exclude_non_diagnosis', rationale: 'This is a counselling/encounter service, not a disease diagnosis.' }),
  decision({ normalizedName: 'familyplanningimplantinsertion', sourceCodes: ['Z30.017'], status: 'exclude_non_diagnosis', rationale: 'This is a contraceptive procedure/service, not a disease diagnosis.' }),
  decision({ normalizedName: 'lactuloseintolerance', sourceCodes: ['OPDC06A-GENERALOP'], status: 'needs_clinical_review', rationale: 'The supplied value is a G-DRG code, not an ICD-10 diagnosis code. Verify the intended clinical diagnosis separately; do not seed the tariff code as an ICD code.' }),
  decision({ normalizedName: 'mvaeou', sourceCodes: ['O06'], status: 'exclude_non_diagnosis', rationale: 'MVA/EOU is a procedure/service label. The O06 code describes an outcome of pregnancy category and should not be used as a procedure code.' }),
  decision({ normalizedName: 'postnatal', sourceCodes: ['O80.9'], status: 'exclude_non_diagnosis', rationale: 'Postnatal care is an encounter/care category, not a disease diagnosis.' }),
  decision({ normalizedName: 'review', sourceCodes: ['1'], status: 'exclude_non_diagnosis', rationale: 'Review is an administrative/encounter label, not a disease diagnosis.' }),
  decision({ normalizedName: 'spontaneousvaginaldeliverywithwithoutepisiotomy', sourceCodes: ['O75.6'], status: 'exclude_non_diagnosis', rationale: 'This is a delivery/procedure classification, not a disease diagnosis.' }),
  decision({ normalizedName: 'spontaneousvaginaldeliverywithepisiotomytear', sourceCodes: ['O75.6.'], status: 'exclude_non_diagnosis', rationale: 'This is a delivery/procedure classification, not a disease diagnosis.' }),
];

export function validateDiagnosisCatalogueReviewRegistry(
  rows: DiagnosisCatalogueReviewDecision[] = DIAGNOSIS_CATALOGUE_REVIEW_DECISIONS,
): string[] {
  const issues: string[] = [];
  const keys = new Set<string>();
  for (const row of rows) {
    const key = `${row.normalizedName}|${[...row.sourceCodes].sort().join(',')}`;
    if (keys.has(key)) issues.push(`duplicate decision: ${key}`);
    keys.add(key);
    if (!row.normalizedName.trim()) issues.push('decision has an empty normalized name');
    if (!row.sourceCodes.length) issues.push(`decision has no source codes: ${row.normalizedName}`);
    if (!row.rationale.trim()) issues.push(`decision has no rationale: ${row.normalizedName}`);
    if (row.automaticApply !== false) issues.push(`automatic apply must remain disabled: ${row.normalizedName}`);
    if (row.clinicalApprovalRequired !== true) issues.push(`clinical approval must remain required: ${row.normalizedName}`);
    if (row.status === 'candidate_code_correction' && (!row.proposedCode || !row.proposedName)) {
      issues.push(`candidate correction is missing a proposed code/name: ${row.normalizedName}`);
    }
  }
  return issues;
}
