/** Formatting-only key: clinical synonyms are deliberately not merged. */
export function diagnosisNameKey(value: string): string {
  return value.normalize('NFKC').trim().toLocaleLowerCase().replace(/[\\s\\p{P}\\p{S}]+/gu, '');
}

/** Basic ICD-10 category/subcategory syntax check; this does not validate clinical correctness. */
export function normalizePlausibleIcd10Code(value: string | null | undefined): string | null {
  if (!value) return null;
  const normalized = value.trim().toUpperCase().replace(/\\s+/g, '');
  return /^[A-Z][0-9]{2}(?:\\.[A-Z0-9]{1,4})?$/.test(normalized) ? normalized : null;
}

export function classifyDiagnosisMatch(args: {
  nameMatchCount: number;
  validCodeMatchCount: number;
  hasValidLegacyCode: boolean;
}): string {
  if (args.nameMatchCount === 1) return 'exact_name_match';
  if (args.nameMatchCount > 1) return 'ambiguous_duplicate_name_in_veridian';
  if (args.validCodeMatchCount > 0) return 'plausible_icd10_code_match_only_unverified';
  if (!args.hasValidLegacyCode) return 'invalid_or_missing_legacy_code';
  return 'not_found_in_veridian';
}

type DiagnosisAuditEntry = {
  legacyDiagnosisId: string | null;
  legacyName: string;
  legacyIcdCode: string | null;
  normalizedLegacyIcdCode: string | null;
  attendanceDiagnosisUsageCount: number;
  primaryAttendanceUsageCount: number;
  usedInAttendance: boolean;
  isUnknownPlaceholder: boolean;
  classification: string;
  exactNameCandidates: Array<{ id: string; name: string; icdCode: string | null; isActive: boolean; isCurated: boolean }>;
  plausibleCodeCandidatesUnverified: Array<{ id: string; name: string; icdCode: string | null; isActive: boolean; isCurated: boolean }>;
  nameMatchCodeDisagreements: Array<{ id: string; name: string; legacyCode: string | null; veridianCode: string | null }>;
};

/**
 * Creates an explicitly unapproved, human-review worklist. It never proposes
 * an automatic clinical crosswalk and excludes the UNKNOWN placeholder.
 */
export function buildDiagnosisClinicalReviewRegister(entries: DiagnosisAuditEntry[]) {
  const rows = entries.filter(entry => !entry.isUnknownPlaceholder).map(entry => {
    const candidates = entry.classification === 'exact_name_match'
      || entry.classification === 'ambiguous_duplicate_name_in_veridian'
      ? entry.exactNameCandidates
      : entry.plausibleCodeCandidatesUnverified;
    const hasUncuratedTarget = candidates.some(candidate => !candidate.isCurated);
    const reviewReason = entry.nameMatchCodeDisagreements.length > 0
      ? 'code_disagreement'
      : entry.classification === 'ambiguous_duplicate_name_in_veridian'
        ? 'ambiguous_target'
        : hasUncuratedTarget
          ? 'uncurated_target'
          : entry.classification;
    const priority = entry.usedInAttendance ? 'used_first' : 'unused_catalogue';
    return {
      legacyDiagnosisId: entry.legacyDiagnosisId,
      legacyName: entry.legacyName,
      legacyIcdCode: entry.legacyIcdCode,
      normalizedLegacyIcdCode: entry.normalizedLegacyIcdCode,
      attendanceDiagnosisUsageCount: entry.attendanceDiagnosisUsageCount,
      primaryAttendanceUsageCount: entry.primaryAttendanceUsageCount,
      usedInAttendance: entry.usedInAttendance,
      classification: entry.classification,
      reviewPriority: priority,
      reviewReason,
      reviewStatus: 'pending_clinical_review',
      proposedVeridianDiagnosisId: null,
      proposedVeridianDiagnosisName: null,
      proposedVeridianIcdCode: null,
      reviewerDecision: null,
      reviewerNotes: null,
      candidates,
      nameMatchCodeDisagreements: entry.nameMatchCodeDisagreements,
    };
  }).sort((a, b) =>
    Number(b.usedInAttendance) - Number(a.usedInAttendance)
    || (b.attendanceDiagnosisUsageCount + b.primaryAttendanceUsageCount) - (a.attendanceDiagnosisUsageCount + a.primaryAttendanceUsageCount)
    || a.legacyName.localeCompare(b.legacyName)
    || String(a.legacyDiagnosisId).localeCompare(String(b.legacyDiagnosisId))
  );

  return {
    status: 'review_only_no_approvals',
    totalRows: rows.length,
    usedRows: rows.filter(row => row.usedInAttendance).length,
    unusedRows: rows.filter(row => !row.usedInAttendance).length,
    pendingRows: rows.length,
    excludedUnknownPlaceholderRows: entries.filter(entry => entry.isUnknownPlaceholder).length,
    rows,
    note: 'No row is approved for mapping. Candidate matches are evidence only; clinical equivalence and ICD-10 correctness require human verification. Do not import attendance diagnoses from this register.',
  };
}
