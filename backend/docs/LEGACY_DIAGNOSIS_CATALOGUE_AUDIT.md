# HospitalBooks diagnosis catalogue audit

This is a read-only inventory and comparison step. It reads a **completed** HospitalBooks archive run and the current Veridian `Diagnosis` catalogue. It does not connect to the live HospitalBooks SQL Server, create or update Veridian diagnoses, create crosswalks, or migrate attendance diagnoses.

## Run

From `backend/`:

```bash
npm run legacy:diagnosis-catalogue-audit -- --run-key=hospitalbooks-recopy-2026-12-17
```

The command requires `LEGACY_SQLSERVER_DATABASE` in `.env` so the archive reader can identify the completed archive. It rejects missing or incomplete archive runs. Use the known completed run key; do not use the partial/failed 29 December archive.

The full JSON report is written to `backend/tmp/legacy-diagnosis-catalogue-audit-<timestamp>.json`. It now includes a `clinicalReviewRegister` worklist in the same file; no second command or database write is required.

## Reading the report

Every HospitalBooks `Diagnosis_List` row is retained, including unused entries. Each entry includes the original ID, name, untrusted source code, code-format status, attendance-diagnosis usage, primary-attendance usage, and candidate Veridian records.

Classification rules:

- `exact_name_match`: exactly one Veridian diagnosis has the same name after conservative case/spacing/punctuation normalization. This is a catalogue-name match, not clinical approval.
- `ambiguous_duplicate_name_in_veridian`: more than one Veridian diagnosis has that normalized name; resolve the target duplicate before mapping.
- `plausible_icd10_code_match_only_unverified`: no exact name match, but a code with basic ICD-10 syntax matches a Veridian code. This remains unverified evidence only; syntax does not prove that the code is valid or clinically equivalent.
- `not_found_in_veridian`: no exact name or plausible same-code candidate exists; the legacy code has plausible syntax.
- `invalid_or_missing_legacy_code`: no exact name match and the legacy code is blank, a placeholder (for example `ICD`, `-`, `.`, `<U>`), or malformed.

The audit flags exact-name records whose plausible legacy code differs from the Veridian code. The Veridian code remains the trusted value; a disagreement requires review and is never resolved by copying the HospitalBooks code.

Duplicate HospitalBooks name groups retain all source IDs, original and normalized code values, per-record use counts, aggregate use counts, and whether the group contains used records. These groups are review evidence, not instructions to delete source rows or merge clinical concepts.

The `unknownPlaceholder` summary isolates records named `<UNKNOWN>` (or equivalent) and their primary-attendance references. These references are not clinical diagnoses and must not be migrated as diagnosis links.

## Clinical review register\n\nThe `clinicalReviewRegister` section contains one row for every non-placeholder HospitalBooks diagnosis, including unused catalogue entries. Rows are ordered with used diagnoses first, then by attendance usage. Each row preserves the original HospitalBooks ID, name, raw and normalized code, usage counts, classification, and Veridian candidate evidence.\n\nEvery row starts with `reviewStatus: pending_clinical_review`; proposed target fields, reviewer decision, and reviewer notes are empty. `reviewReason` highlights code disagreement, ambiguous target, uncurated target, or the audit classification. These are review flags, not suggested clinical decisions. The `<UNKNOWN>` placeholder is excluded from the worklist and its reference counts remain in the audit summary.\n\nThe register is explicitly `review_only_no_approvals`. It must not be treated as a crosswalk or import file. Do not fill target IDs or approve mappings by code similarity alone.\n\n## Clinical review and next steps

1. Review used diagnoses first, then unused catalogue entries.
2. Resolve duplicate names and target duplicate Veridian diagnoses.
3. Confirm clinical equivalence before approving any alias. Similar wording or a plausible matching code is not enough.
4. Verify every proposed new diagnosis and ICD-10 code against an authoritative ICD-10 reference and applicable Ghana NHIA/GDRG requirements.
5. Add only reviewed diagnoses to Veridian's own catalogue through its controlled catalogue process.
6. Re-run the diagnosis migration preview after catalogue additions. Only then should attendance diagnosis links be migrated.

The audit intentionally does not assign codes, infer synonyms, add diagnoses, or migrate attendance diagnoses. It is safe to run repeatedly and does not alter operational records.
