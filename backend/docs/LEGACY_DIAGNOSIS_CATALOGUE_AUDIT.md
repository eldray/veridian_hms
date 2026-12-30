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

## Clinical review register

The `clinicalReviewRegister` section contains one row for every non-placeholder HospitalBooks diagnosis, including unused catalogue entries. Rows are ordered with used diagnoses first, then by attendance usage. Each row preserves the original HospitalBooks ID, name, raw and normalized code, usage counts, classification, and Veridian candidate evidence.

Every row starts with `reviewStatus: pending_clinical_review`; proposed target fields, reviewer decision, and reviewer notes are empty. `reviewReason` highlights code disagreement, ambiguous target, uncurated target, or the audit classification. These are review flags, not suggested clinical decisions. The `<UNKNOWN>` placeholder is excluded from the worklist and its reference counts remain in the audit summary.

The register is explicitly `review_only_no_approvals`. It must not be treated as a crosswalk or import file. Do not fill target IDs or approve mappings by code similarity alone.

## Clinical review and next steps

1. Review used diagnoses first, then unused catalogue entries.
2. Resolve duplicate names and target duplicate Veridian diagnoses.
3. Confirm clinical equivalence before approving any alias. Similar wording or a plausible matching code is not enough.
4. Verify every proposed new diagnosis and ICD-10 code against an authoritative ICD-10 reference and applicable Ghana NHIA/GDRG requirements.
5. Add only reviewed diagnoses to Veridian's own catalogue through its controlled catalogue process.
6. Re-run the diagnosis migration preview after catalogue additions. Only then should attendance diagnosis links be migrated.

The audit intentionally does not assign codes, infer synonyms, add diagnoses, or migrate attendance diagnoses. It is safe to run repeatedly and does not alter operational records.


## Reviewed missing-diagnosis worklist

Use the exact full JSON audit produced by the read-only audit command. The review command consumes that file and compares proposed codes against the bundled WHO ICD-10 reference and the checked-in Veridian seed catalogue:

```bash
npm run legacy:diagnosis-catalogue-review -- --input=tmp/legacy-diagnosis-catalogue-audit-<timestamp>.json
```

It writes a separate `tmp/legacy-diagnosis-catalogue-review-<timestamp>.json` report. It does not write to the database, modify `diagnoses.json`, approve historical mappings, or migrate attendance diagnoses.

The decision register covers all 105 source rows classified as `not_found_in_veridian`, preserving each HospitalBooks ID, original name, original code and usage counts. It proposes standard medical terminology and candidate WHO ICD-10 codes where the source wording supports them. It separately identifies services/status/external-cause records and rows requiring clinical clarification. WHO-code presence confirms only that the code exists in the bundled WHO reference; it does not prove that the code is appropriate for the source record.

The checked-in seed catalogue currently contains 611 rows. The source audit recorded 747 live target diagnoses at audit time, a difference of 136. The review report exposes this mismatch and does not treat the seed file as a complete copy of the live database. Reconcile the live database additions before changing the seed catalogue.

No proposed row is approved for catalogue insertion or historical mapping. In particular, do not add vague, ambiguous, procedure, status, fetal-outcome or external-cause labels as disease diagnoses. Only after the clinical review is approved should catalogue additions and the diagnosis migration preview be updated.


### First review-pass counts (2026-12-30 audit)

The checked-in decision register assigns a disposition to all 105 missing source IDs:

- 56 source rows are candidate diagnoses/injuries.
- 10 source rows are not disease diagnoses (procedures/services, fetal outcome, status or external cause).
- 39 source rows need clinical clarification before a diagnosis/code can safely be approved.
- 53 distinct proposed ICD-10 codes are listed; all 53 exist in the bundled WHO reference. This verifies code presence, not whether every code is appropriate for its source row.
- Six proposed codes overlap the checked-in seed catalogue (E54, K26.9, Z30.0, K25.9, V89.2 and H52.7). Eight source rows carry one of these code overlaps because some IDs are duplicates/variants.
- The live database presence of those six codes is **unknown** from the audit's missing-row classification. The audit-time live count (747) and checked-in seed count (611) differ, so do not treat a seed overlap as a live target match.

The 56 candidate rows are not 56 new catalogue insertions. Duplicate IDs, existing seed codes, service/status codes, and unresolved clinical qualifiers must be reconciled first.


## Live Veridian versus canonical seed reconciliation

Before expanding the diagnosis seed catalogue, reconcile the live Veridian database against the exact canonical seed source used by `seed:core`:

- Live source: Prisma `Diagnosis` table in the database selected by `DATABASE_URL`.
- Seed source: `backend/src/data/diagnoses.json` (611 rows at the time this diagnostic was introduced), loaded by `backend/src/seed/coreSeed.ts`.
- Command: `npm run legacy:diagnosis-catalogue-reconcile` from `backend/`.

The command is a **read-only diagnostic**, registered separately from the operational cutover import/rollback phases. The master cutover does not run it implicitly; run it explicitly before considering catalogue expansion. It reads the live table with Prisma `findMany` and does not invoke `seed:core`.

The timestamped JSON report is written to `backend/tmp/diagnosis-catalogue-live-reconciliation-<timestamp>.json`. The reconciliation now uses conservative normalized diagnosis names as the primary comparison, consistent with the HospitalBooks matching rule: an exact name match is recognized even when source/live ICD-10 codes differ. ICD-10 code comparisons remain separate diagnostics; the report flags same-name/different-code groups rather than treating those rows as additional diagnoses. It also reports live-only and seed-only diagnosis names. No fuzzy synonym matching or automatic clinical aliasing is performed. It includes row and unique-code counts, live-only and seed-only codes with full rows, name-first live-only and seed-only diagnosis groups, same-name/different-code groups, same-code/different-name pairs, shared-code field differences (including activity and curated flags when seed values are present), duplicate code groups, and normalized-name groups with multiple codes.

No rollback is needed because no writes occur. Do not use the report to automatically overwrite the seed file or live catalogue. Review the differences first, especially same-code/different-name pairs and any live-only diagnoses, then decide which live entries should be preserved in the canonical seed catalogue.

## Live-only catalogue reconciliation — 30 December 2026

The read-only live reconciliation found 136 rows in the live database that were not represented in the canonical seed catalogue. The rows are not all new diseases: they include existing diagnoses with spelling/name variants, code errors, procedures, service encounters, observation/detention entries and ambiguous clinical labels.

The canonical seed has been expanded only with additional diagnosis concepts whose WHO ICD-10 code and description are present in the bundled WHO reference. Labels that do not establish a specific diagnosis or subtype (including generic preterm labour without delivery status, broad jaw osteitis/osteomyelitis, and generic genitourinary infection) are deliberately left for review. Existing Veridian concepts are reused through the explicit name-first alias map in `src/migration/hospitalbooks/diagnosisMapper.ts`. Legacy ICD-10 values are not used as the mapping key.

Examples of corrections:
- Scorpion sting maps to `T63.2`; legacy `W52` is a crowd/stampede crushing injury code.
- Spontaneous abortion maps to `O03.-`; `O04` denotes medical abortion.
- Allergic conjunctivitis maps to `H10.1`; `H16.2` denotes keratoconjunctivitis.
- Generic shock maps to `R57.9`; `R57.0` is cardiogenic shock and `R58` is haemorrhage.
- The legacy asthma code `I45.9` is not an asthma code; the existing Veridian asthma entry is reused.
- Diabetes subtype, hypoglycaemic coma, drug coma, unspecified retinopathy, nonspecific eye infection, undifferentiated sepsis, and other labels without enough clinical detail remain unmapped rather than guessed.

Procedures and service/encounter labels (including incision and drainage, antenatal/postnatal care, delivery methods, family-planning procedures, MVA/EOU and detention for observation) are not inserted as disease diagnoses. They remain for their respective workflow/catalogue mapping.

The additions use provisional general OPD G-DRG links (OPDC06A/OPDC06C) only. No diagnosis-specific inpatient Annex C family is asserted until it is verified. The seed uses the normal internal DIAG-<ICD10> fallback for catalogue identity; it does not create or infer a diagnosis-specific NHIS tariff. The seed update is idempotent by ICD-10 code. No live database write or migration apply is performed by this change.

WHO ICD-10 reference: https://icd.who.int/browse10/2019/en


Additional name-first decisions:
- Unspecified enteritis maps to WHO `A09.9`; bacterial gastroenteritis maps separately to `A04.9`.
- Gingivitis NOS maps to `K05.1` (WHO includes gingivitis NOS under chronic gingivitis).
- Minor laceration without a stated site maps to `T14.1`.
- Stress NOS maps to `Z73.3`.
- Pneumonia complicating pregnancy maps to `O99.5`; the underlying pneumonia subtype should also be retained when available.
- Skin sepsis is represented as local pyoderma `L08.0`; a septic toe wound without organism detail maps to local skin infection `L08.9`.
- Shigellosis spelling variant `SHIGELOSIS` maps to `A03.9`; uterine fibroids map to the existing `D25.9` diagnosis.

The remaining unmatched labels are not auto-mapped where the name is clinically insufficient or the record is not a diagnosis. Examples include diabetes without a defensible subtype, diabetic foot ulcer without diabetes type, hypoglycaemic/drug coma, pseudocyesis, salivary-gland tumour without behaviour, drug-resistant malaria (resistance modifier requires supplementary coding), preterm labour without delivery outcome, and vague pregnancy/genitourinary conditions. Procedures and services remain excluded.
- Periodontitis NOS maps to WHO `K05.3` (the WHO inclusion term is periodontitis NOS), not the broader periodontal-disease-unspecified code `K05.6`.
