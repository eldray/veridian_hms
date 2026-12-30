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
