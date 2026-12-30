# HospitalBooks diagnosis catalogue audit

This is a read-only inventory and comparison step. It reads a **completed** HospitalBooks archive run and the current Veridian `Diagnosis` catalogue. It does not connect to the live HospitalBooks SQL Server, create or update Veridian diagnoses, create crosswalks, or migrate attendance diagnoses.

## Run

From `backend/`:

```bash
npm run legacy:diagnosis-catalogue-audit -- --run-key=hospitalbooks-recopy-2026-12-17
```

The command requires `LEGACY_SQLSERVER_DATABASE` in `.env` so the archive reader can identify the completed archive. It rejects missing or incomplete archive runs. Use the known completed run key; do not use the partial/failed 29 December archive.

The full JSON report is written to `backend/tmp/legacy-diagnosis-catalogue-audit-<timestamp>.json`.

## Reading the report

Each HospitalBooks `Diagnosis_List` entry is retained, including unused entries. The report includes its original ID, name, untrusted source ICD code, active value, number of attendance-diagnosis uses, and number of attendances where it appears as the primary diagnosis.

Classification rules:

- `exact_name_match`: one Veridian diagnosis has the same name after conservative case/spacing/punctuation normalization.
- `ambiguous_duplicate_name_in_veridian`: more than one Veridian diagnosis has that normalized name.
- `legacy_code_matches_only_unverified`: no exact name match, but a Veridian ICD code equals the HospitalBooks code. This is evidence only, **not an approved match**, because HospitalBooks codes are not trusted.
- `not_found_in_veridian`: neither an exact normalized name nor a same-code candidate was found.

Veridian candidate details include the Veridian diagnosis ID, name, ICD-10 code, active state and curated state. Duplicate HospitalBooks name groups are reported separately.

## Clinical review and next steps

1. Review all entries, prioritizing diagnoses used frequently and diagnoses marked `not_found_in_veridian`.
2. Confirm clinical equivalence before approving any alias. Similar wording is not enough.
3. Verify each proposed new diagnosis and ICD-10 code against an authoritative ICD-10 reference and the applicable Ghana NHIA/GDRG requirements.
4. Add only reviewed diagnoses to Veridian's own catalogue through its controlled catalogue process.
5. Re-run the diagnosis migration preview after catalogue additions. Only then should attendance diagnosis links be migrated.

The audit intentionally does not automatically assign a code, infer synonyms, or add diagnoses. It is safe to run repeatedly and does not alter operational records.
