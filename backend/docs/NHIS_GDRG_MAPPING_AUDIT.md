# NHIS diagnosis/procedure/G-DRG mapping audit — initial findings

**Branch:** `audit/nhis-diagnosis-procedure-gdrg-linkage`  
**Status:** Initial static integrity review; clinical tariff validation is still in progress.

## Structural checks

Against the branch's checked-in tariff and catalogues:

- Tariff catalogue: 444 G-DRG entries
- Diagnosis-to-G-DRG mappings: 496 unique ICD mapping keys
- Procedure-to-G-DRG mappings: 339 procedure keys
- Procedure catalogue: 339 codes; all are represented in procedure mappings
- Every mapping's selected primary G-DRG is present in that mapping
- No diagnosis or procedure mapping references a G-DRG missing from the tariff catalogue
- No duplicate keys in either mapping table
- No diagnosis mapping keys that are absent from the diagnosis catalogue

These checks only validate code/link structure. They do **not** establish that every clinical grouping is correct according to NHIA Annex C.

## Diagnosis codes requiring Annex C cross-mapping (22 codes)

The diagnosis catalogue has these ICD-10 codes with no *direct* diagnosis-to-G-DRG mapping in our seed. This is **not evidence that NHIA has no applicable G-DRG for them**. Several conditions are grouped under broader G-DRGs, and must be mapped through the exact Annex C inclusion rows and specialty/procedure rules before being considered uncovered:

`A20.9, A21.9, A22.9, A23.9, A38.9, A66.9, B06.9, B27.9, H00.1, H33.2, J30.9, J91.8, J93.1, J96.9, K21.0, K21.9, K29.00, K29.50, R99, Z79.01, Z86.11, Z86.19`

K52.9 (non-infective acute gastroenteritis) has now been linked to MEDI26A and PAED34C, following the NHIA manual's inclusion of K52 under MEDI26 and the existing paediatric non-specific abdominal mapping pattern. The direct mapping-gap review queue is therefore reduced to 22 codes. The paediatric link is an inferred umbrella mapping from the existing mapping convention and remains subject to Annex C verification. These codes are tracked as a review queue, not asserted to be tariff gaps. The prior regression test that asserted this list as an unmapped-gap set was removed and replaced with a catalogue-presence check. Do not assign guessed codes. Map each diagnosis to the actual Annex C grouping and its applicable age/specialty/procedure conditions. Some history/status codes and brought-in-dead records may not be claim-driving diagnoses and require separate handling.

The manual explicitly confirms broader groupings—for example, Crohn's disease, ulcerative colitis and IBS in MEDI25 (Gastrointestinal Tract Bleeding); dyspepsia and chronic pancreatitis in MEDI26 (Non-Specific Abdominal Conditions); and STDs in MEDI31 (Localised Infections). These examples illustrate why absence of a direct ICD link cannot be equated with absence of a G-DRG. These group examples are not a substitute for validating each of the 22 remaining codes.

## Duplicate diagnosis catalogue entries

Repeated ICD codes (catalogue entries, not mapping keys):

- `C44.9`: basal cell carcinoma and squamous cell carcinoma of skin
- `A71.9`: duplicate trachoma unspecified
- `E11.319`: type 2 diabetes with retinopathy / diabetic retinopathy unspecified
- `E11.621`: type 2 diabetes with foot ulcer / diabetic foot ulcer
- `B02.9`: shingles labels
- `M10.9`: duplicate gout unspecified
- `M1A.9`: chronic gout / gouty arthropathy
- `F53.0`: duplicate postpartum depression
- `A33`: duplicate neonatal tetanus
- `R19.7`: duplicate diarrhea unspecified
- `K59.00`: duplicate constipation unspecified
- `R55`: syncope and collapse / transient loss of consciousness

These may be catalogue label variants or duplicates; they should be reconciled without deleting clinically meaningful entries or breaking existing references.

## Confirmed procedure linkage

- Thoracostomy/chest tube insertion is represented in the procedure mapping table as `ASUR03A` (adult) and `PSUR34C` (child). Both tariff entries exist in the current checked-in dataset. A focused regression test now asserts these links. NHIA manual Annex C associates pleural effusion/pneumothorax diagnoses with thoracostomy/chest tube procedure groups; the diagnosis itself must not be auto-assigned the procedure G-DRG unless the procedure was performed.

## Confirmed mapping added during review

- `K52.9` (Non-infective acute gastroenteritis) → `MEDI26A` (adult, Non-Specific Abdominal Conditions) and `PAED34C` (child, Non-Specific Abdominal Condition), with OPD fallback links retained. The NHIA manual explicitly includes K52 in MEDI26; paediatric grouping is aligned with existing mappings but marked for Annex C confirmation.

## Implementation work in this PR

- Corrected principal G-DRG scoring so a performed surgical procedure outranks a primary diagnosis mapping in surgical encounters.
- Added a regression case for a non-primary procedure mapping outranking a primary diagnosis.
- Added structural integrity tests for diagnosis/procedure mapping tariff references and primary codes.
- Replaced the direct-mapping gap test with a review-queue presence check; the queue now excludes K52.9 after its mapping was added.

## Next verification stages

1. Manually verify Annex C diagnosis and procedure groupings for all 23 review codes, including umbrella groupings (e.g. Localised Infections, Obstructive Airway Disease, and the relevant digestive/respiratory groupings); assign only exact Annex C-backed links.
2. Verify the code actually sent for each diagnosis/procedure in the generated e-claim payload against the NHIA XML specification.
3. Inspect the multi-procedure and additional-procedure reimbursement logic; the tariff manual's multiple-surgery rules must not be inferred from the G-DRG mapping alone.
4. Check specialty, case type, age, accreditation/facility level, and tariff-effective date interactions.
5. Run backend tests/CI and review the resulting changes before merging.

## Source references

- NHIA Downloads portal: https://www.nhis.gov.gh/downloads
- NHIA Tariffs Operation Manual v22: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf
- NHIA e-Claims XML standard v8.6: https://nhis.gov.gh/files/NHIA%20Standardized%20e-claims%20interface%28XML%29%20v8.6.pdf


## Complete diagnosis catalogue mapping coverage (PR branch update)

Static reconciliation of the current catalogue and mapping table:
- Diagnosis catalogue: **631 unique ICD codes**.
- Diagnosis-to-G-DRG mapping entries: **631 unique ICD keys** (complete catalogue coverage).
- Missing diagnosis mapping keys: **0**.
- Duplicate diagnosis mapping keys: **0**.
- Obsolete mapping keys not in catalogue: **0**.
- Invalid tariff references in diagnosis mappings: **0** (all referenced codes exist in the checked-in tariff dataset).

### Verification status
- **497 existing mapping entries** remain eligible for seed/automatic resolution, subject to the prior audit and the resolver's encounter/age/facility rules.
- **134 newly completed candidate mappings are marked `status: 'provisional'`** with explanatory notes. They are catalogue-complete but have not been verified code-by-code against the exact NHIA Annex C rows. The diagnosis seed now deliberately skips provisional mappings so they do not silently become automatic claim tariff links.
- This means mapping coverage is complete structurally, but tariff accuracy is **not** claimed to be 100% verified. The provisional list must be validated and status promoted only when official tariff evidence is confirmed.

### Resolver rules retained
- OPD attendance stays OPD; a completed procedure may carry its own ZOOM tariff line where the claim format supports it. Do not change the encounter principal solely because a minor ZOOM procedure was performed.
- Routine ANC/PNC attendance remains distinct and uses OPDC02A when non-admitted.
- Medical inpatient principal diagnosis uses the applicable medical/paediatric grouping; admitted OBGYN cases use the OBGY family where applicable.
- Surgical inpatient G-DRG selection requires a qualifying performed procedure and actual admission. A minor outpatient procedure must not trigger inpatient surgery grouping.
- Adult/child tariff selection follows the tariff age split and the actual available code.
- Observation/detention is ZOOM; procedure tariffs must remain distinct from diagnosis-only links.



## Follow-up audit status — 23 November 2026

- The diagnosis catalogue contains **631 unique codes**.
- The mapping table contains **630 active mapping records** plus one intentionally commented exclusion for **R99 (brought-in-dead)**. R99 is not a claim-driving diagnosis and should not be treated as a missing mapping.
- **112 candidate mapping records remain provisional** after 22 were verified against Annex C. One pre-existing K52.9 link was also corrected and marked verified. The other **496 legacy mapping records remain seed-eligible**, which is not the same as confirming every older link against Annex C.
- Initial CI identified three regressions: two OPD performed-procedure ZOOM links lost their origin during billability filtering, and the catalogue test treated intentionally excluded R99 as required. Those fixes were committed. A later resolver safeguard now also requires a completed procedure-origin link for surgical tariffs; full CI validation of the latest branch head remains outstanding.
- Annex C mapping verification remains in progress; no claim is made that all 112 remaining provisional or 496 legacy links are tariff-verified. Only mappings evidenced by Annex C or exact documented tariff rules should be promoted.


## Annex C verification pass — 23 November 2026

The following 22 provisional diagnosis records were checked against the exact diagnosis/indication rows in the official NHIA Tariffs Operation Manual v22 and promoted to verified. One additional pre-existing K52.9 record was corrected: its unsupported paediatric link was removed and its adult MEDI26 link was explicitly marked verified. Where the manual only listed an adult or paediatric grouping, the unlisted age-band candidate was removed rather than inferred.

| ICD-10 | Verified G-DRG link(s) | Annex C basis |
|---|---|---|
| A04.7 | MEDI23A, PAED31C | Diarrhoea/vomiting; necrotising enterocolitis |
| A66.9 | PAED43C | Yaws (paediatric) |
| E88.9 | PAED07C | Metabolic diseases (paediatric neonatal group) |
| K52.9 | MEDI26A | Other non-infective gastroenteritis/colitis; no PAED34 link is listed |
| I49.9 | MEDI07A | Other cardiac arrhythmias |
| K30 | MEDI26A | Dyspepsia |
| K62.5 | MEDI25A | K62 other diseases of anus and rectum |
| K70.10 | MEDI24A | K70 alcoholic liver disease |
| L23.9 | MEDI31A, PAED26C | Adult localised infections; paediatric skin/subcutaneous diseases |
| L30.9 | MEDI18A, PAED26C | Adult and paediatric skin/subcutaneous diseases |
| M25.50, M25.60, M25.40 | MEDI30A, PAED38C | M25 other joint disorders in both age-band tables |
| R10.84 | MEDI26A, PAED34C | R10.4/R10.8 abdominal pain groupings |
| S00.90XA | ORTH24A, ORTH24C | Superficial injury of head; conservative management |
| D57.00, D57.01 | MEDI16A, PAED24C | D57.0 haemoglobinopathy with crisis |
| N72 | OBGY09A | Inflammatory disease of cervix uteri/vulva |
| N95.1 | OBGY09A | Menopausal disorders |
| O12.1 | OBGY09A | Gestational oedema/proteinuria |
| O13.9 | OBGY09A | Gestational hypertension without significant proteinuria |
| O24.419 | OBGY09A | Diabetes in pregnancy |
| O30.003 | OBGY09A | Multiple gestation |

**Not yet complete:** 112 diagnosis candidates remain provisional and are still excluded from automatic seeding. The other 496 legacy mapping records have not yet been individually reconciled against every Annex C indication. Structural presence in the local tariff JSON is not proof of clinical mapping correctness. No claim of 100% mapping verification is made.

Source: NHIA Tariffs Operation Manual v22, Annex C, adult medicine and paediatrics (MEDI/PAED tables), and obstetrics/gynaecology (OBGY table). Official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.


## Surgical G-DRG activation guard

A second resolver issue was identified during the audit: an Annex C diagnosis/indication link could select a surgical G-DRG even when the associated operation had not been performed. The resolver now rejects a tariff marked `isSurgical` when it arrives from a diagnosis link. It remains eligible when the tariff is linked from a completed procedure, and a performed inpatient surgical procedure outranks the primary diagnosis even when the attendance label itself is not 'surgery'. Non-surgical inpatient conservative-management tariffs remain eligible from diagnosis links.

The G-DRG tariff data already contains an explicit `isSurgical` boolean for all 444 tariff rows. The database model and seed now persist this field, with a migration adding the column and backfilling all 280 surgical tariff rows, so existing databases receive the correct flags immediately. Regression tests cover both the surgical-procedure requirement and the conservative-management exception. This enforces the agreed rule: an inpatient surgical G-DRG requires an actual admission and a performed qualifying procedure.

## Annex C follow-up — J90 pleural effusion

A further exact-code check of the official NHIA Tariffs Operation Manual v22, Annex C, confirmed that J90 (pleural effusion) is listed as an indication under:
- **ASUR03A** — adult thoracostomy and chest tube insertion.
- **PSUR34C** — paediatric thoracostomy and chest tube insertion.

The earlier provisional generic respiratory links (MEDI22A / PAED30C) were removed from this diagnosis mapping because J90 is explicitly listed under the thoracostomy groups in Annex C. The mapping is now marked verified and includes only the adult and paediatric tariff codes shown in the manual. This does not mean pleural effusion alone qualifies the claim for a surgical tariff: the principal-G-DRG resolver rejects surgical tariffs sourced only from a diagnosis link and requires the corresponding completed procedure-origin link. Regression coverage checks both age bands and that guard.

These follow-up verifications reduce the provisional diagnosis mapping queue from 112 to **110**. The remaining provisional mappings and the legacy mappings still require individual Annex C review; catalogue completeness is not clinical validation.

Source: NHIA Tariffs Operation Manual v22, Annex C, Adult Surgery ASUR03 and Paediatrics Surgery PSUR34 (official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf).

## Annex C follow-up — K21.9 gastro-oesophageal reflux

The Annex C paediatric surgery table explicitly lists K21.9 (gastro-oesophageal reflux) under **PSUR14C — Thoracotomy and oesophageal surgery**. The provisional generic abdominal links (MEDI26A / PAED34C) were removed from this diagnosis mapping. No adult K21.9 link is added because the checked Annex C rows do not list one.

PSUR14C is a surgical tariff. As with J90, a diagnosis link alone cannot select it: the resolver requires the completed oesophageal procedure-origin link. The regression test verifies the paediatric tariff and this procedure guard.

This verification reduces the remaining provisional diagnosis mapping queue to **110**. The rest of the provisional and legacy mappings remain subject to individual Annex C validation.

Source: NHIA Tariffs Operation Manual v22, Annex C, Paediatrics Surgery PSUR14 (official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf).


## Multiple-procedure reimbursement assessment — 26 November 2026

The NHIA Tariffs Operation Manual v22, section 3.5 (printed pages 9–10), states:
- Where multiple surgical procedures are conducted during one admission, the first major procedure is reimbursed at its full tariff and the second procedure at 20% of its tariff.
- For a bilateral procedure, 120% of that procedure's tariff is payable.
- For multiple dental procedures involving multiple teeth, the first tooth is paid in full and each additional tooth attracts 20% of its tariff.

### Current application behaviour

The NHIS claim-generation path currently selects one principal G-DRG and sets the claim amount to the principal tariff plus covered medicines. Supporting diagnosis, investigation and procedure rows are saved as zero-value itemised lines. There is no additional-procedure or bilateral adjustment in that calculation.

The current clinical data model also does not capture the information needed to apply these rules safely:
- Procedure records do not identify whether a procedure is the first/second *major* procedure for reimbursement.
- Procedure records do not capture laterality or indicate that the same procedure was performed bilaterally.
- Dental procedure lines do not capture the number of separately treated teeth.

### Decision / safe next step

Do **not** automatically add 20% to every second procedure or 120% to any repeated procedure. The manual's rule is conditional, and the current records cannot reliably distinguish major procedures, bilateral work, or additional teeth. Applying the percentage to every procedure would risk overclaiming.

A safe implementation requires structured, auditable procedure attributes (major-procedure designation, laterality/bilateral indicator, and tooth count where relevant), validation against the exact tariff/procedure configuration, and a single shared reimbursement calculator used by claim generation, editing, finalization, batch totals and exports. The calculation must use the existing tariff amounts supplied for this installation; tariff catalogue amounts must not be changed as part of this work.

This is an identified reimbursement-logic gap, not a diagnosis-mapping correction. No tariff amount or mapping was changed in this assessment.

Source: NHIA Tariffs Operation Manual v22, section 3.5, printed pages 9–10 (official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf).


## e-claims XML format compatibility check — 26 November 2026

The published NHIA standardized e-claims XML methodology v8.6 (2018-08-25) specifies a document rooted at `<batch>`, with `GeneralInformation`, `BatchInformation`, `ProviderInformation`, and `Patients/PatientData/Claims/Claim` structures. It uses fields such as `ClaimIdentificationNumber`, `MemberNumber`, `ServiceType`, `TotalCost`, `TreatmentsCount`, and `MedicinesCount`.

The facility's stored export sample `all(2).xml` uses a different `<claims>` root and a flatter per-claim structure (`claimid`, `memberInfo`, `serviceInfo`, `diagnoses`, `investigations`, `procedures`, and `medicines`). The current `NHISClaimXMLBuilder` and its tests are intentionally aligned with this facility sample.

These are materially different formats. The public v8.6 document is dated 2018, while the facility sample is a 2026 export. It would be unsafe to replace the live format with the older public schema without confirming which format the current NHIA submission channel accepts for this facility.

### Decision / next verification

- Preserve the current facility XML format for now; do not change the root, element names, nesting, or date conventions based only on the older public v8.6 PDF.
- Obtain the current accepted NHIA upload template or a recent successful/accepted export from the facility's portal.
- Compare that accepted document with `NHISClaimXMLBuilder` and add an automated structural/schema regression test against the confirmed current format.
- Keep CLAIM-it JSON/XML as a separate integration contract; do not mix its payload shape with the facility batch XML.

Sources:
- NHIA, *Standardized e-claims interface for health providers' Hospital Information Systems, XML Methodology v8.6*, document history and file structure (2018-08-25): https://nhis.gov.gh/files/NHIA%20Standardized%20e-claims%20interface%28XML%29%20v8.6.pdf.
- Facility sample: `all(2).xml` in the project Library.


## Annex C verification pass — 7 December 2026

The current seed contained 101 provisional diagnosis records. One was checked against the official NHIA Tariffs Operation Manual v22, Annex C, Adult Medicine:

- **A64 — Unspecified sexually transmitted disease → MEDI31A (Localised Infections, adult medicine).** Annex C explicitly includes A64 in the MEDI31 group. The corresponding paediatric PAED39 list does not include A64, so no paediatric inpatient mapping was added. The record is now marked verified; the standard OPD fallback links remain in place.

This reduces the provisional queue from **101 to 100**. No other provisional mapping was promoted in this pass without an exact Annex C diagnosis/indication match. In particular, a nearby or clinically related code is not treated as proof for an unspecified or different ICD-10 code.

Source: NHIA, *Tariffs Operation Manual 2022*, Annex C, Adult Medicine, page 111 (printed page; PDF text lines 5506–5541), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.


## Annex C verification pass — provisional code review batch 2 (7 December 2026)

This pass reviewed selected provisional communicable/respiratory, genitourinary, and obstetrics/gynaecology candidates against the corresponding exact-code rows in Annex C. The purpose was to prevent broad ICD-family similarity from becoming an automatic inpatient mapping.

### Adult and paediatric localised-infection rows

The MEDI31 and PAED39 tables explicitly list codes including L03, N39.0, B01, B00, B02, J40, J20, J41, J01, J32, J18.9, J98, J32.9, H66.9, J02.9, J98.8 and L01. The adult MEDI31 table additionally lists L23.9 and A64. These rows do not establish a match for a different, nearby code.

The following provisional candidates were checked against those rows and were **not promoted**: A20.9, A21.9, A22.9, A23.9, A38, A05.9, A16.9, A17.9, A49.9, B06.9, B27.9, B34.9, B55.9, B57, B59, B60, J11.1, J22, J30, J30.4, N30.9 and N39.9. In particular:
- A20.3 is listed elsewhere in the adult/paediatric systemic-infection tables; that does not verify A20.9.
- N39.0 is listed for urinary tract infection; that does not verify N39.9 or N30.9.
- J40/J20/J41/J01/J32/J18.9/J98/J02.9 are the listed respiratory codes in these rows; they do not establish J11.1, J22, J30 or J30.4.

### Obstetrics and gynaecology rows

The OBGY09 expectant-management/medical-treatment row lists specific codes including N73.9, N72, N70, O21, O12, O13, R10.2, N95.1, O26.9, O20.0, O22.8, O86.1, O24.9, O25, O30.9, O74.9, O85, O88.8, O89 and O92.7. OBGY12 lists N75.9, N89.9, N90.9, O71.9, O87.8 and O92.7. OBGY09 was explicitly modified to include only specific pregnancy complications.

The following provisional candidates were checked against the relevant OBGY09/OBGY12 indications and **not promoted**: N94.9, N83.2, N94.6, O20.9, O98.6, O46.9, O42.9, O86.0, O99.0, N89.8, N76.0, N76.1, N91.2, N95.0, N95.2, N94.3, N83.5, N96, O11, O41.0, O36.5, O47.9, O70.9, O91.2, O92.2, O99.2, O99.4 and O98.4. Examples of distinctions retained:
- O20.0 is listed; O20.9 is not thereby verified.
- O86.1 is listed; O86.0 is not thereby verified.
- N89.9 is listed under OBGY12; N89.8 is not thereby verified.
- O92.7 is listed; O92.2 is not thereby verified.
- N95.1 is listed under OBGY09 and is already a verified mapping; that does not verify N95.0 or N95.2.

### Outcome

No mapping was promoted in this batch. The provisional mapping queue remains **100 unique ICD-10 codes**. This is an evidence-based hold, not a statement that these diagnoses are excluded from NHIS coverage. Any mapping should be added only when the exact diagnosis/indication and applicable age, specialty and procedure conditions are supported by the tariff documentation. Surgical G-DRGs remain dependent on the corresponding completed procedure.

### Tariff-version caveat

The NHIA downloads portal currently lists the Tariffs Operation Manual v22 alongside separate provider tariff schedules. NHIA also announced training on revised service tariffs in November 2025. The v22 Annex C remains the source used for the diagnosis-to-group cross-check in this pass; tariff amounts and any later grouping changes must be checked against the applicable current facility tariff schedule and NHIA instructions before billing changes are made.

Sources:
- NHIA, Tariffs Operation Manual v22, Annex C, Adult Medicine (MEDI31), printed pages 110–111; Paediatrics (PAED39), printed page 137; Obstetrics and Gynaecology (OBGY09/OBGY12), printed pages 114–115: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- NHIA Downloads portal: https://www.nhis.gov.gh/downloads.
- NHIA, “NHIA Begins Training on Revised Tariffs and DRG Application”, 21 November 2025: https://www.nhis.gov.gh/News/nhia-begins-training-on-revised-tariffs-and-drg-application--6010.


## Annex C verification pass — provisional code review batch 3 (7 December 2026)

This pass checked a further selected group of haematology, endocrine, cardiac, gastrointestinal, neonatal, ophthalmic, musculoskeletal/trauma, symptom and family-planning candidates against the relevant Annex C rows. No automatic diagnosis-to-inpatient mapping was promoted in this pass.

### Exact-code findings and hold decisions

- **Anaemia:** D64.9 and D63.8 were not promoted. MEDI06 lists D50.9, D50–D59 families and the named subcodes D51.9/D58.9; PAED06 lists D50.9, D50, D51, D52, D53 and D55, with continuation entries for D56–D59. The manual's listed anaemia codes do not establish D64.9 or D63.8 as exact matches.
- **Cardiac rhythm:** I49 is listed under MEDI07 as other cardiac arrhythmias. I47.9 is a different ICD family and was not promoted on that basis.
- **Gastrointestinal:** K27 (peptic ulcer) appears under the non-specific abdominal grouping; it does not establish K29.0 or K29.5 (gastritis) as exact matches. No K29 candidate was promoted.
- **Neonatal:** PAED13 lists P22.0, P28.1 and P22. P28.9 is not an exact listed code and was not promoted. P70.4 was also not identified as an exact Annex C match in the neonatal rows reviewed.
- **Musculoskeletal and soft tissue:** Annex C includes M79 as an indication for soft-tissue lumps under an excision/biopsy procedure group. That does not make M79.9 an automatic diagnosis-only surgical mapping: the documented lump and completed procedure must support the relevant procedure-origin G-DRG. M54.9 and S13.4/S16 were not identified as exact codes in the rows reviewed.
- **Injury:** T14 appears as a broad injury indication in several surgical/procedure rows, and T14.3 is separately listed for sprain/strain. This does not justify assigning all T14 subcodes, including T14.9, to those surgical G-DRGs. The procedure-origin and completed-procedure requirement remains in force.
- **Other reviewed candidates:** H33.2, E16.2, E78.0, E78.5, K11.7, K12.1, K76.8, R03.0, R09.8, R12, R23.8, R25, R32, R63.4, R63.5, Z30.0, Z30.4 and Z32.0 were not promoted from the Annex C rows checked. Family-planning ZOOM codes are service/procedure groupings; their existence does not establish a diagnosis-only mapping for these Z codes.

The above are mapping-verification decisions only. They do not mean that a condition is excluded from the NHIS benefit package or that no claim can be made where a qualifying service/procedure is performed. No code was promoted solely because it shared a broad ICD family with a listed indication.

### Provisional queue

The source mapping file still contains **100 unique provisional ICD-10 entries**. This batch did not change that count. The seed continues to exclude provisional mappings from automatic claim resolution.

### Repository tariff-data provenance check — 7 December 2026

The current repository file `backend/src/data/gdrgTariffs.json` declares:
- Source label: **August 2026 NHIS Service Tariffs — Private Primary Hospital (Level C), Catering Exclusive**.
- Effective date: **2026-08-01**.
- **444** G-DRG tariff records across 12 MDC prefixes.
- **0 duplicate G-DRG codes**.

This corrects any earlier description of the repository tariff data as merely the 2022 schedule. The NHIA public Downloads page currently exposes the Tariffs Operation Manual v22 and the Private Primary Care (Catering Exclusive) PDF, whose cover and introduction identify it as the 2022 Version 2.0 schedule effective 1 October 2022. NHIA's public announcement confirms a 50% service-tariff increase effective August 2026, but that announcement alone does not publish the full facility-specific 444-row schedule or validate every local amount.

Therefore, retain the repository's August 2026 dataset as the current configured data source; do not overwrite it with the public 2022 PDF, apply a blanket 50% calculation, or infer unlisted tariff values. The facility should retain the approved August 2026 Level C catering-exclusive schedule/notification as the source-of-truth evidence for future amount reconciliation. Diagnosis grouping review continues to use Annex C v22 unless NHIA issues a replacement grouping manual.

Sources:
- NHIA Tariffs Operation Manual v22, Annex C, Adult Medicine (MEDI06–MEDI31), Paediatrics (PAED06/PAED13), Orthopaedics and other procedure groupings: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- NHIA Downloads page and Private Primary Care (Catering Exclusive) tariff booklet (2022 Version 2.0, effective 1 October 2022): https://nhis.gov.gh/downloads.
- NHIA, “NHIA Starts Partial Implementation of Revised Service Tariffs”, 15 August 2026: https://www.nhis.gov.gh/News/nhia-starts-partial-implementation-of-revised-service-tariffs-6434.
- Repository source data: `backend/src/data/gdrgTariffs.json` (metadata and structural count checked on 7 December 2026).


## Annex C verification pass — provisional code review batch 4 (7 December 2026)

This pass checked the 15 provisional diagnosis records not yet explicitly discussed in the preceding three provisional-review notes. The exact ICD-10 strings were checked against the relevant diagnosis/indication entries in NHIA Tariffs Operation Manual v22, Annex C. No exact Annex C match was established for these candidates, so **none was promoted** and no diagnosis-to-G-DRG links were changed.

### Exact-code hold decisions

- **Cardiovascular:** I95.9 (hypotension, unspecified) was not found as an exact Annex C indication in the reviewed cardiovascular rows. It is not interchangeable with I49 (other cardiac arrhythmias), which is already a separately verified code.
- **Obstetrics:** O23.9 (genitourinary tract infection in pregnancy) and O99.8 (other specified diseases/conditions complicating pregnancy) were not found as exact listed indications in the OBGY medical-management rows checked. The specific OBGY09 pregnancy-complication list must not be expanded to every O-code in the same chapter.
- **Metabolic/symptom:** R73.0 (abnormal glucose tolerance test) was not found as an exact Annex C indication. It remains a documentation/OPD candidate and must not be converted into a diabetes inpatient grouping without a supported diagnosis.
- **Gastrointestinal infection:** A04.8 (other specified bacterial intestinal infections) was not found as an exact listed indication. A04.7, which has its own verified diarrhoea/vomiting grouping, does not establish A04.8.
- **Parasitic/helminthic diagnoses:** B68.9, B69.9, B78.9, B80, B81.4, B81.8, B82.0 and B82.9 were not found as exact Annex C indications in the reviewed infectious/helminthic rows. B83.9 is a separately verified code under MEDI26/PAED34; it does not validate these other ICD-10 codes.
- **Other infectious-agent code:** B98.0 was not found as an exact Annex C indication. A causative-agent code should not inherit an inpatient grouping solely because a related underlying infection may be listed.
- **Gastrointestinal:** K29.6 (other gastritis) was not found as an exact Annex C indication in the rows checked. The K27 peptic-ulcer entries and MEDI26 dyspepsia grouping do not establish K29.6.

### Outcome and safeguards

- The 15 records remain `status: 'provisional'`; the existing seeder continues to exclude their unverified clinical/inpatient links from automatic claim resolution.
- No tariff amounts, mapping arrays, or resolver rules were changed.
- A missing exact Annex C text match is a reason to withhold an automatic inpatient mapping, not a declaration that the clinical service is excluded from NHIS benefits. A claim may still be supported by a different verified diagnosis, an eligible OPD attendance, or a completed qualifying procedure.
- The remaining provisional queue is **100 unique ICD-10 entries**. The next major verification task is the separate reconciliation of the 496 legacy mapping records that predate the provisional queue; their existing seed eligibility must not be mistaken for completed Annex C validation.

Source: NHIA, *Tariffs Operation Manual 2022*, Annex C, official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.


## Legacy mapping correction — batch 1 (7 December 2026)

A first exact-code reconciliation of existing non-provisional mappings identified three legacy links that did not match the NHIA Tariffs Operation Manual v22, Annex C. The seed mappings have been corrected and regression tests added:

| ICD-10 | Previous mapping | Correct Annex C mapping | Basis |
|---|---|---|---|
| A80.9 — Polio | MEDI12A / PAED20C | MEDI11A / PAED19C | Adult and paediatric Annex C rows list A80.9 under Paralytic Conditions |
| A17.0 — TB meningitis | MEDI30A / PAED38C | MEDI10A / PAED18C | Adult and paediatric Annex C rows list A17.0 under Non-Traumatic Coma |
| A33 — Neonatal tetanus | PAED07C | PAED14C | Annex C lists A33 under PAED14 Neonatal Septicaemia / Severe neonatal infections |

The existing OPD fallbacks on A80.9 are retained. No adult mapping was added for A33: the exact Annex C indication is neonatal tetanus under the paediatric neonatal infection group. The corrections change diagnosis-to-G-DRG links only; tariff amounts, procedure mappings and resolver behaviour are unchanged.

Regression tests assert the exact G-DRG arrays, primary G-DRG and presence of each linked code in the facility tariff dataset.

Sources:
- NHIA Tariffs Operation Manual v22, Annex C, Adult Medicine, printed pages 105–106: MEDI10 and MEDI11, including A17.0 and A80.9 (official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf).
- NHIA Tariffs Operation Manual v22, Annex C, Paediatrics, printed page 133: PAED14, PAED18 and PAED19, including A33, A17.0 and A80.9 (same official PDF).


## Legacy mapping correction — batch 2: Shigellosis age-specific grouping (7 December 2026)

The adult MEDI23 diarrhoea/vomiting Annex C row lists the A03 Shigellosis family. The paediatric PAED31 row lists A03.9 specifically, rather than the entire A03 family. The legacy mappings for A03.0, A03.1, A03.2, A03.3 and A03.8 incorrectly inherited PAED31C. Those five records now retain adult MEDI23A only; A03.9 remains linked to MEDI23A and PAED31C. OPD fallback behaviour is unchanged.

This correction does not infer that unlisted paediatric subcodes inherit a family-level code. No tariff amounts, procedure mappings or resolver rules were changed. Regression coverage asserts adult-only links for the five subcodes and preserves the explicit A03.9 paediatric link.

Source: NHIA, Tariffs Operation Manual v2022, Annex C, Adult Medicine MEDI23 and Paediatrics PAED31, official PDF: https://nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf (adult MEDI23, printed page 108; paediatric PAED31, printed page 135).


## Legacy mapping correction — malaria ICD specificity (7 December 2026)

The malaria mappings were reconciled against the exact ICD-10 subcodes and NHIA Tariffs Operation Manual v22 Annex C. The previous legacy links incorrectly treated B50.8, B51.9 and B52.9 as if they were the B54 malaria indication. They now remain provisional with general OPD fallbacks only; no inpatient malaria group is seeded automatically for these codes until NHIA confirms the applicable grouping.

### Exact mapping outcomes

| ICD-10 | Corrected mapping | Reason |
|---|---|---|
| B54 — Unspecified malaria | MEDI28A / PAED36C plus OPD fallbacks | Annex C explicitly lists B54 under adult MEDI28 Malaria and paediatric PAED36 Malaria. |
| B50.0 — Cerebral falciparum malaria | MEDI41A / PAED46C | Annex C explicitly lists B50.0 under the separate adult and paediatric Cerebral Malaria groups. |
| B50.8 — Other severe/complicated falciparum malaria | OPD fallbacks only; provisional | WHO ICD-10 defines B50.8 as other severe/complicated falciparum malaria. It is not cerebral malaria; MEDI29/PAED37 are specifically Black Water Fever and the manual restricts that grouping to inpatient management of Black Water Fever only. Do not substitute MEDI28/PAED36 or blackwater fever automatically. |
| B51.9 — Vivax malaria without complication | OPD fallbacks only; provisional | The reviewed Annex C malaria entry lists B54, not B51.9. |
| B52.9 — Malariae malaria without complication | OPD fallbacks only; provisional | The reviewed Annex C malaria entry lists B54, not B52.9. |

The diagnosis catalogue label for B50.8 was also corrected: it previously called this code uncomplicated falciparum malaria, contrary to the WHO ICD-10 descriptor. Its diagnosis name and description now identify it as other severe/complicated falciparum malaria. The B50.0 cerebral-malaria mapping remains unchanged and verified.

Regression tests assert the exact B54 and B50.0 groupings, provisional OPD-only seeding for B50.8/B51.9/B52.9, and the corrected B50.8 catalogue description. No tariff amounts, procedure mappings or resolver rules were changed.

Sources:
- NHIA, Tariffs Operation Manual v2022, introduction section 3.3 (MEDI28/PAED36 malaria, MEDI29/PAED37 blackwater fever and cerebral malaria MEDI41/PAED46) and Annex C, adult medicine and paediatrics: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- WHO ICD-10, B50–B54: B50.0 cerebral complications; B50.8 other severe/complicated falciparum malaria; B51.9 vivax malaria without complication; B52.9 malariae malaria without complication; B54 unspecified malaria: https://icd.who.int/browse10/2019/en/GetConcept?ConceptId=B50.


## Legacy mapping correction — batch 4: leprosy, mumps and helminth codes (7 December 2026)

The next exact-code reconciliation identified five legacy records that inherited broad localised-infection mappings without an exact diagnosis-to-G-DRG match in the reviewed Annex C tables. They now remain provisional with general OPD fallbacks only:

| ICD-10 | Diagnosis | Previous links | Updated links | Finding |
|---|---|---|---|---|
| A30.9 | Leprosy, unspecified | MEDI31A / PAED39C / OPD fallbacks | OPDC06A / OPDC06C | No exact A30.9 diagnosis link identified in Annex C. |
| B26.9 | Mumps without complication | MEDI31A / PAED39C / OPD fallbacks | OPDC06A / OPDC06C | No exact B26.9 diagnosis link identified in Annex C. |
| B76.9 | Hookworm disease, unspecified | MEDI31A / PAED39C / OPD fallbacks | OPDC06A / OPDC06C | No exact B76.9 link identified. MEDI26's generic B83.9 (helminthiasis) and B89 (parasitic diseases) entries do not establish this exact subcode as a mapped indication. |
| B77.9 | Ascariasis, unspecified | MEDI31A / PAED39C | OPDC06A / OPDC06C | No exact B77.9 link identified in Annex C. |
| B79 | Cysticercosis | MEDI31A / PAED39C | OPDC06A / OPDC06C | No exact B79 link identified in Annex C. |

The correction does not declare these conditions clinically ineligible for NHIS benefits. It withholds automatic inpatient grouping until an exact applicable Annex C mapping is verified. The general OPD fallbacks remain available. MEDI26's explicitly listed B83.9 and B89 entries are preserved and are not changed by this batch.

Regression tests assert that all five records remain provisional and seed only the general OPD fallback codes. No tariff amounts, procedure mappings, diagnosis catalogue labels or resolver rules were changed.

Source: NHIA, *Tariffs Operation Manual v2022*, Annex C, especially Adult Medicine MEDI26 (B83.9 and B89) and MEDI31, and the Paediatrics tables. Official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.

## Legacy mapping correction — batch 3: helminthic and Buruli-ulcer diagnoses (7 December 2026)

A further exact-code reconciliation identified five legacy diagnosis mappings that had inherited broad localised-infection or ulcer groupings without an exact Annex C diagnosis indication. They now retain general OPD fallbacks only and are marked provisional:

| ICD-10 | Previous links | Updated links | Finding |
|---|---|---|---|
| B65.9 — Schistosomiasis | MEDI31A / PAED39C / OPD fallbacks | OPDC06A / OPDC06C | Annex C mentions B65.9 only as an indication for ASUR28 genitourinary surgery. That is a procedure indication, not a diagnosis-only MEDI31/PAED39 mapping. |
| B72 — Dracunculiasis | MEDI31A / PAED39C | OPDC06A / OPDC06C | No exact B72 diagnosis mapping identified in Annex C. |
| B73 — Onchocerciasis | MEDI31A / PAED39C / OPD fallbacks | OPDC06A / OPDC06C | No exact B73 diagnosis mapping identified in Annex C. |
| B74.9 — Filariasis, unspecified | MEDI31A / PAED39C | OPDC06A / OPDC06C | B74 appears in specific surgical indication rows; this does not establish a diagnosis-only MEDI31/PAED39 link. |
| A31.1 — Cutaneous mycobacterial infection (Buruli ulcer) | MEDI35A / PAED43C / OPD fallbacks | OPDC06A / OPDC06C | No exact A31.1 diagnosis mapping identified in Annex C. |

The B65.9 reference to ASUR28 is not discarded as a possible procedure claim: the relevant G-DRG must be selected from a mapped, completed procedure, not auto-selected merely because the diagnosis is present. No procedure mapping or tariff amount was changed.

Regression coverage asserts that all five codes remain provisional and seed only the general OPD fallback links. No other mappings, resolver rules or live data were changed.

Sources:
- NHIA Tariffs Operation Manual v22, Annex C, ASUR28 Genitourinary surgery, printed page 95: B65.9 Schistosoma Granuloma appears as a procedure indication. Official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- NHIA Tariffs Operation Manual v22, Annex C, MEDI31/PAED39 localised-infection rows and MEDI35/PAED43 ulcer rows: no exact B65.9, B72, B73, B74.9 or A31.1 diagnosis link identified in the reviewed rows.

## Respiratory mapping correction — pneumonia subcodes and bronchiolitis (7 December 2026)

A code-level review of Annex C corrected the respiratory candidates as follows:

| ICD-10 | Updated diagnosis mapping | Evidence |
|---|---|---|
| J18.9 | MEDI31A / PAED39C | Explicitly listed under adult MEDI31 and paediatric PAED39 |
| J18.1 | OPDC06A / OPDC06C only; provisional | Annex C lists J18.9, not this distinct subcode |
| J18.0 | OPDC06A / OPDC06C only; provisional | Annex C lists J18.9, not this distinct subcode |
| J13 | OPDC06A / OPDC06C only; provisional | No exact J13 entry in the reviewed MEDI31/PAED39 rows |
| J21.9 | PAED30C plus OPD fallbacks; verified | Annex C lists J21 and J21.9 under PAED30 Obstructive Airway Disease <12 years; it is not a MEDI31/PAED39 code |

The previous broad assignment of J21.9 to MEDI31A/PAED39C was incorrect. It is now assigned to PAED30C for paediatric claims only; no adult inpatient link is inferred. The J18.9 grouping is preserved. The provisional pneumonia subcodes remain available through general OPD fallbacks and are not auto-promoted to inpatient groups.

Regression tests cover the three provisional pneumonia subcodes, preserve J18.9, and assert the PAED30C bronchiolitis mapping. No tariff amounts, procedure mappings or resolver rules were changed, and no live database seed was run.

Source: NHIA, *Tariffs Operation Manual v2022*, Annex C: Adult Medicine MEDI31 (printed page 110), Paediatrics PAED30 (printed pages 134–135), and PAED39 (printed page 137). Official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.

The same exact-code check also removed unsupported inherited localised-infection links from the following respiratory diagnoses. J01.9 remains linked because Annex C lists the J01 acute-sinusitis category; J02.9 remains linked because it is explicitly listed.

| ICD-10 | Updated diagnosis mapping | Finding |
|---|---|---|
| J06.9 | OPDC06A / OPDC06C only; provisional | Not explicitly listed in the reviewed MEDI31/PAED39 rows |
| J00 | OPDC06A / OPDC06C only; provisional | Not explicitly listed in the reviewed MEDI31/PAED39 rows |
| J02.0 | OPDC06A / OPDC06C only; provisional | Annex C lists J02.9, not J02.0 |
| J04.0 | OPDC06A / OPDC06C only; provisional | Not explicitly listed in the reviewed MEDI31/PAED39 rows |
| J01.9 | MEDI31A / PAED39C | Covered by the listed J01 acute-sinusitis category |
| J02.9 | MEDI31A / PAED39C | Explicitly listed as pharyngitis |

The regression test now checks these exact codes alongside the pneumonia subcodes and bronchiolitis. These provisional records remain eligible for general OPD billing and are not auto-promoted to inpatient groupings.

## Current reconciliation snapshot — 7 December 2026

A fresh static count against the current main branch after the respiratory correction PR:

- Diagnosis catalogue: **611 unique ICD-10 codes**.
- Diagnosis mapping records: **610 active records**, with R99 intentionally excluded as brought-in-dead.
- Duplicate active mapping keys: **0**.
- Provisional mapping records: **152**. These remain restricted to the general OPD fallbacks by the seed helper and are not promoted to automatic clinical-family grouping.
- Explicitly marked verified: **89** mapping records, including the legacy batches reviewed through 7 December 2026.
- Legacy records without an explicit verification status: **369**. These remain seed-eligible under the current resolver, but have not yet all been independently reconciled against Annex C; absence of the provisional flag must not be read as proof of a complete current-manual audit.

The earlier catalogue totals and provisional counts above in this document are historical snapshots from prior audit passes. Use this dated snapshot as the current structural count.

### B50.8 morbidity-reporting classification — deliberately unresolved

The diagnosis catalogue currently describes B50.8 as “Other severe and complicated malaria due to Plasmodium falciparum” but assigns the GHS morbidity group uncomplicated_malaria_suspected. This is inconsistent with the ICD-10 meaning of B50.8 and needs correction before relying on that diagnosis in morbidity reports.

However, it must **not** be silently changed to either severe_malaria_lab_confirmed or severe_malaria_non_lab_confirmed based on the ICD code alone. WHO ICD-10 defines B50.8 as other severe/complicated falciparum malaria; Ghana Health Service malaria guidance states that severe malaria diagnosis requires parasitological confirmation by microscopy or RDT. The current diagnosis record does not itself prove which test was performed or preserve its result. The reporting classification should therefore be reconciled against the actual encounter laboratory result and the applicable DHIMS2/GHS reporting instructions before changing the morbidity group.

Until that rule is confirmed, leave the existing morbidity group unchanged and flag B50.8 for manual reporting review. Do not use the diagnosis code alone to manufacture a laboratory-confirmed status.

Sources:
- WHO ICD-10 B50: https://icd.who.int/browse10/2019/en/GetConcept?ConceptId=B50
- Ghana Health Service, Guidelines for Case Management of Malaria in Ghana, sections 2.2, 3.3 and 4.2: https://ghs.gov.gh/api/media/file/GUIDELINES_FOR_CASE_MANAGEMENT_OF_MALARIA.pdf



## Annex C verification pass — provisional infectious-disease review batch 5 (7 December 2026)

This pass rechecked the exact ICD-10 codes for the remaining immunisable/epidemic infectious-disease candidates against NHIA Tariffs Operation Manual v22, Annex C, including the adult MEDI30/MEDI31 and paediatric PAED38/PAED39 systemic/severe/localised infection groupings.

| ICD-10 | Diagnosis | Finding | Outcome |
|---|---|---|---|
| A39.0 | Meningococcal meningitis | No exact A39.0 entry was identified in the reviewed Annex C tables. The manual's systemic/severe infection groupings include selected meningitis codes (for example G00/G03), but that does not establish this distinct A39.0 code as an automatic match. | Retain provisional OPDC06A/OPDC06C only |
| A39.4 | Meningococcaemia | No exact A39.4 entry was identified. Do not infer a septicaemia mapping solely from the clinical relationship to other A40/A41 codes. | Retain provisional OPDC06A/OPDC06C only |
| A37.0 / A37.9 | Pertussis | No exact A37 code was identified in the reviewed systemic, severe or localised infection groupings. | Retain provisional OPDC06A/OPDC06C only |
| A36.9 | Diphtheria | No exact A36 code was identified in the reviewed groupings. | Retain provisional OPDC06A/OPDC06C only |
| B05.9 | Measles | No exact B05 code was identified in the reviewed groupings. Do not inherit a localised-infection grouping simply because other viral exanthems or infections are listed. | Retain provisional OPDC06A/OPDC06C only |
| A95.9 | Yellow fever | No exact A95 code was identified in the reviewed groupings. The presence of selected mosquito-borne viral fever and viral haemorrhagic fever codes does not establish A95.9 as an included code. | Retain provisional OPDC06A/OPDC06C only |

The codes remain marked `status: 'provisional'`; no inpatient mapping was promoted. This is a diagnosis-to-G-DRG mapping decision, not a determination that the underlying conditions or clinically necessary services are excluded from the NHIS benefits package. Where a claim has a different supported primary diagnosis or a qualifying completed procedure, it must be assessed under that applicable rule.

No mapping arrays, tariff amounts, procedure mappings, resolver logic, diagnosis catalogue records or live database records were changed in this documentation pass.

Source: NHIA, *Tariffs Operation Manual v2022*, Annex C, Adult Medicine and Paediatrics tables, official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.



## Annex C verification pass — tuberculosis diagnosis review batch 6 (7 December 2026)

This pass checked the remaining provisional tuberculosis diagnosis codes against the relevant adult MEDI and paediatric PAED diagnosis groupings in NHIA Tariffs Operation Manual v22, Annex C. The review distinguishes diagnosis-specific groupings from procedure indications and from the separately listed TB meningitis code.

| ICD-10 | Diagnosis | Finding | Outcome |
|---|---|---|---|
| A15.0 | Pulmonary TB, microscopy confirmed | No exact A15.0 diagnosis entry was identified in the reviewed Annex C adult/paediatric medical groupings. | Retain provisional OPDC06A/OPDC06C only |
| A15.1 | Pulmonary TB, culture confirmed | No exact A15.1 entry identified. | Retain provisional OPDC06A/OPDC06C only |
| A15.2 | Pulmonary TB, histologically confirmed | No exact A15.2 entry identified. | Retain provisional OPDC06A/OPDC06C only |
| A15.3 | Pulmonary TB, bacteriologically unconfirmed | No exact A15.3 entry identified. | Retain provisional OPDC06A/OPDC06C only |
| A15.6 | Tuberculous pleurisy | No exact A15.6 entry identified. | Retain provisional OPDC06A/OPDC06C only |
| A16.2 | Pulmonary TB, not confirmed bacteriologically | No exact A16.2 entry identified. | Retain provisional OPDC06A/OPDC06C only |
| A19.9 | Miliary TB, unspecified | No exact A19.9 entry identified in the reviewed systemic/severe infection groupings. | Retain provisional OPDC06A/OPDC06C only |
| A17.0 | Tuberculous meningitis | Kept separate: Annex C explicitly lists A17.0 under adult MEDI10 Non-Traumatic Coma and paediatric PAED18 Non-Traumatic Coma. | Preserve verified MEDI10A/PAED18C mapping |

Do not infer a general TB inpatient grouping from the existence of the A17.0 meningitis mapping. Likewise, any surgical or diagnostic procedure tariff must be selected from its applicable completed-procedure mapping, not inferred from the TB diagnosis alone.

The seven provisional records remain marked `status: 'provisional'` and seed only the general OPD fallback codes. This does not determine clinical eligibility for NHIS-covered TB care; it only withholds automatic inpatient G-DRG assignment without an exact Annex C basis.

No mapping arrays, tariff amounts, procedure mappings, resolver logic, diagnosis catalogue records or live database records were changed in this documentation-only pass.

Source: NHIA, *Tariffs Operation Manual v2022*, Annex C, Adult Medicine and Paediatrics tables, official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.



## Annex C verification pass — gastrointestinal and intestinal infection review batch 7 (7 December 2026)

This pass checked the remaining provisional intestinal-infection candidates against the specific diarrhoea/vomiting diagnosis lists in NHIA Tariffs Operation Manual v22, Annex C: adult MEDI23 and paediatric PAED31. The manual's listed examples include A00, A03 (adult), A03.9 (paediatric), A04.7, A06.0 and A09; the presence of those entries is not a blanket inclusion of every infectious gastroenteritis or amoebiasis subcode.

| ICD-10 | Diagnosis | Finding | Outcome |
|---|---|---|---|
| A04.5 | Campylobacter enteritis | Not listed in the reviewed MEDI23/PAED31 diagnosis rows. | Retain provisional OPDC06A/OPDC06C only |
| A04.8 | Other specified bacterial intestinal infections | Not listed in the reviewed MEDI23/PAED31 diagnosis rows. | Retain provisional OPDC06A/OPDC06C only |
| A06.1 | Chronic intestinal amoebiasis | Annex C identifies A06.0, not this distinct A06.1 subcode, in adult MEDI23. | Retain provisional OPDC06A/OPDC06C only |
| A07.1 | Giardiasis | Not listed in the reviewed MEDI23/PAED31 diagnosis rows. | Retain provisional OPDC06A/OPDC06C only |
| A07.2 | Cryptosporidiosis | Not listed in the reviewed MEDI23/PAED31 diagnosis rows. | Retain provisional OPDC06A/OPDC06C only |
| A08.4 | Other viral intestinal infection | Not listed in the reviewed MEDI23/PAED31 diagnosis rows. | Retain provisional OPDC06A/OPDC06C only |

Preserve the already supported mappings for A06.0 (adult MEDI23A) and A09 (MEDI23A/PAED31C). Do not expand these entries to clinically related but separately coded diagnoses without an exact Annex C entry or written NHIA clarification.

These six records remain provisional and seed only the general OPD fallback codes. This finding concerns automatic diagnosis-to-G-DRG assignment; it does not declare that the conditions or their necessary treatment are excluded from NHIS benefits.

No mapping arrays, tariff amounts, procedure mappings, resolver logic, diagnosis catalogue records or live database records were changed in this documentation-only pass.

Source: NHIA, *Tariffs Operation Manual v2022*, Annex C, Adult Medicine MEDI23 (printed page 108) and Paediatrics PAED31 (printed page 135), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.


## Annex C verification pass — genitourinary and obstetric diagnosis review batch 8 (7 December 2026)

This pass reviewed provisional urinary and obstetric diagnoses against the exact diagnosis entries in NHIA Tariffs Operation Manual v22, Annex C. The relevant adult/paediatric localised-infection tables explicitly list N39.0; the OBGY tables separately list specific obstetric diagnoses under OBGY09 and other codes as indications for procedure-led groups. Similar clinical wording is not sufficient to extend a listed code to a different ICD-10 code.

### Genitourinary diagnoses

| ICD-10 | Diagnosis | Annex C finding | Outcome |
|---|---|---|---|
| N30.9 | Cystitis, unspecified | The reviewed MEDI31/PAED39 lists include N39.0, not N30.9. | Retain provisional OPD fallback only |
| N39.9 | Disorder of urinary system, unspecified | The reviewed MEDI31/PAED39 lists include N39.0, not N39.9. | Retain provisional OPD fallback only |
| N39.0 | Urinary tract infection, site not specified | Explicitly listed under adult MEDI31 and paediatric PAED39. | Preserve existing age-dependent MEDI31A/PAED39C mapping |

Do not infer that the specific N39.0 entry automatically includes N30.9 or N39.9. A clinician-recorded N39.0 remains the supported code where it accurately reflects the documented diagnosis.

### Obstetric diagnoses

| ICD-10 | Diagnosis | Annex C finding | Outcome |
|---|---|---|---|
| O20.9 | Early pregnancy haemorrhage, unspecified | OBGY09 lists O20.0 (threatened abortion), not O20.9. | Retain OPDC02A only |
| O98.6 | Protozoal disease complicating pregnancy | No exact O98.6 entry identified in the reviewed OBGY tables. | Retain provisional OPD/ANC fallback only |
| O46.9 | Antepartum haemorrhage, unspecified | No exact O46.9 entry identified in OBGY09. | Retain OPDC02A only |
| O42.9 | Premature rupture of membranes, unspecified | No exact O42.9 entry identified in OBGY09. | Retain OPDC02A only |
| O86.0 | Infection of obstetric surgical wound | OBGY09 explicitly lists O86.1, not O86.0. | Retain provisional OPD/ANC fallback only |
| O99.0 | Anaemia complicating pregnancy, childbirth and puerperium | No exact O99.0 entry identified in OBGY09. | Retain provisional OPD/ANC fallback only |
| O23.9 | Genitourinary infection in pregnancy, unspecified | No exact O23.9 entry identified in OBGY09. O86.1 is a distinct code and must not be substituted. | Retain provisional OPD/ANC fallback only |
| O99.8 | Other specified diseases and conditions complicating pregnancy | No exact O99.8 entry identified in OBGY09. | Retain provisional OPD/ANC fallback only |
| O11 | Pre-existing hypertension with pre-eclampsia | OBGY09 lists O13; OBGY32 includes O10/O15 among caesarean-section indications. Neither establishes O11 as an OBGY09 diagnosis mapping. | Retain provisional OPD/ANC fallback only |
| O41.0 | Oligohydramnios | No exact O41.0 entry identified in the reviewed OBGY tables. | Retain provisional OPD/ANC fallback only |
| O36.5 | Poor fetal growth | No exact O36.5 entry identified in the reviewed OBGY tables. | Retain provisional OPD/ANC fallback only |
| O47.9 | False labour, unspecified | No exact O47.9 entry identified in the reviewed OBGY tables. | Retain provisional OPD/ANC fallback only |
| O70.9 | Perineal laceration during delivery, unspecified | No exact O70.9 entry identified in the reviewed OBGY tables. | Retain provisional OPD/ANC fallback only |
| O91.2 | Non-purulent mastitis associated with puerperium | OBGY09 lists O92.7 (breast/lactation disorder associated with delivery), not O91.2. | Retain provisional OPD/ANC fallback only |
| O92.2 | Other and unspecified disorders of breast associated with childbirth | OBGY09 lists O92.7, not O92.2. | Retain provisional OPD/ANC fallback only |
| O99.2 | Endocrine/nutritional/metabolic disease complicating pregnancy | No exact O99.2 entry identified in OBGY09. | Retain provisional OPD/ANC fallback only |
| O99.4 | Circulatory disease complicating pregnancy | No exact O99.4 entry identified in OBGY09. | Retain provisional OPD/ANC fallback only |
| O98.4 | Viral hepatitis complicating pregnancy | No exact O98.4 entry identified in OBGY09. | Retain provisional OPD/ANC fallback only |

The listed OBGY09 diagnoses remain available for their exact documented ICD codes, including O21, O12, O13, O26.9, O20.0, O22.8, O86.1, O24.9, O25, O30.9, O74.9, O85, O88.8, O89 and O92.7. Procedure-led OBGY groups must continue to depend on the actual completed procedure and the applicable indication; a diagnosis-only match must not manufacture a surgical tariff.

All candidates above remain provisional unless already explicitly identified as verified. This is a diagnosis-to-G-DRG mapping decision, not a determination that the underlying conditions or clinically necessary ANC/obstetric care are excluded from NHIS benefits. No diagnosis should be altered to fit a tariff entry.

No mapping arrays, tariff amounts, procedure mappings, resolver logic, diagnosis catalogue records or live database records were changed in this documentation-only pass.

Sources:
- NHIA, *Tariffs Operation Manual v2022*, Annex C, MEDI31/PAED39 localised-infection tables and OBGY01–OBGY14 tables, official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- Official NHIA manual search extracts: OBGY09 diagnosis list and page 114: https://nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf#page=114.





## Annex C verification pass — non-obstetric gynaecology review batch 9 (7 December 2026)

This pass reviewed remaining provisional gynaecology diagnoses against the specific ICD-10 codes in NHIA Tariffs Operation Manual v22, Annex C, OBGY tables. Diagnosis-only medical management is distinguished from procedure-led surgical groups.

| ICD-10 | Diagnosis | Annex C finding | Outcome |
|---|---|---|---|
| N94.9 | Unspecified condition associated with female genital organs and menstrual cycle | No exact N94.9 entry identified in OBGY09. | Retain provisional OPDC08A/OPDC06A only |
| N83.2 | Other and unspecified ovarian cyst | No exact N83.2 diagnosis-only OBGY09 entry identified. Related ovarian/adnexal codes in procedure groups do not create an automatic medical-management mapping. | Retain provisional outpatient mapping; procedure tariff only if the applicable procedure is performed |
| N94.6 | Dysmenorrhoea, unspecified | No exact N94.6 entry identified in OBGY09. | Retain provisional outpatient mapping |
| N89.8 | Other specified noninflammatory disorders of vagina | OBGY12 lists N89.9 as an indication for incision and drainage, not a general N89.8 medical-management mapping. | Retain provisional outpatient mapping; do not infer procedure tariff |
| N76.0 / N76.1 | Acute/subacute vaginitis and vulvitis | OBGY09 lists N72 (cervicitis/vulvitis) and N70 (salpingitis/oophoritis), but not N76.0 or N76.1. Do not substitute neighbouring inflammatory diagnoses. | Retain provisional OPDC08A/OPDC06A only |
| N91.2 | Amenorrhoea, unspecified | No exact N91.2 entry identified in OBGY09. | Retain provisional outpatient mapping |
| N95.0 | Postmenopausal bleeding | OBGY09 lists N95.1 (menopausal disorders), not N95.0. The distinct code is not automatically included by that entry. | Retain provisional outpatient mapping |
| N95.2 | Postmenopausal atrophic vaginitis | OBGY09 lists N95.1, not N95.2. | Retain provisional outpatient mapping |
| N94.3 | Premenstrual tension syndrome | No exact N94.3 entry identified in OBGY09. | Retain provisional outpatient mapping |
| N83.5 | Torsion of ovary, ovarian pedicle or fallopian tube | No exact diagnosis-only OBGY09 entry identified. Any operative grouping must be based on the completed procedure and applicable indication. | Retain provisional outpatient mapping pending applicable procedure |
| N96 | Recurrent pregnancy loss | No exact N96 entry identified in OBGY09. | Retain provisional outpatient mapping |

The Annex C entries that must remain distinct include N70 and N72 under OBGY09; N95.1 under OBGY09; N75.9 under OBGY10/OBGY12; and N89.9/N90.9 under OBGY12 as indications for incision and drainage. These entries do not authorise automatic mapping of all codes in the same clinical chapter or nearby ICD family.

No diagnosis should be changed to fit a tariff. Procedure-led G-DRGs require the actual completed procedure. These findings concern automatic diagnosis-to-G-DRG assignment and do not declare that the conditions or their necessary care are excluded from NHIS benefits.

No mapping arrays, tariff amounts, procedure mappings, resolver logic, diagnosis catalogue records or live database records were changed in this documentation-only pass.

Source: NHIA, *Tariffs Operation Manual v2022*, Annex C, Obstetrics and Gynaecology tables (printed pages 113–114), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.





## Annex C verification pass — haematology, endocrine and cardiac review batch 10 (7 December 2026)

This pass checked selected provisional diagnoses against the adult MEDI04, MEDI06 and MEDI07 entries in NHIA Tariffs Operation Manual v22, Annex C. A broad clinical relationship is not treated as proof that a distinct ICD-10 code is listed.

| ICD-10 | Diagnosis | Annex C finding | Outcome |
|---|---|---|---|
| D64.9 | Anaemia, unspecified | Adult MEDI06 lists D50–D59 families and selected subcodes D51.9/D58.9; D64.9 is not among the listed codes. | Retain provisional; do not assign MEDI06A from this entry alone |
| D63.8 | Anaemia in other chronic diseases classified elsewhere | Not listed in the reviewed adult MEDI06 entries. The underlying chronic disease and anaemia code are distinct diagnoses. | Retain provisional; do not assign MEDI06A from this entry alone |
| E16.2 | Hypoglycaemia, unspecified | Adult MEDI02/03 diabetes tables list specified diabetes codes and complications; the reviewed MEDI04 table lists other endocrine codes but not E16.2. | Retain provisional; no automatic MEDI02A/MEDI04A link |
| E78.5 | Hyperlipidaemia, unspecified | Not listed in the reviewed adult MEDI04 endocrine diagnosis entries. | Retain provisional; no automatic MEDI04A link |
| E78.0 | Pure hypercholesterolaemia | Not listed in the reviewed adult MEDI04 endocrine diagnosis entries. | Retain provisional; no automatic MEDI04A link |
| I47.9 | Paroxysmal tachycardia, unspecified | MEDI07 lists I49 (other cardiac arrhythmias), not I47.9. Do not extend the I49 code to a distinct I47 subcategory. | Retain provisional; no automatic MEDI07A link |
| I95.9 | Hypotension, unspecified | Not listed in the reviewed adult MEDI07 heart-disease entries. | Retain provisional; no automatic MEDI07A link |

The manual's adult MEDI06 table includes the D50–D59 anaemia families and the specified D51.9 and D58.9 subcodes; MEDI07 lists I49, I20, I21, I22 and selected structural/rheumatic/heart-failure codes. These are exact listed-code findings, not permission to generalise to all clinically related diagnoses. This pass did not independently verify corresponding paediatric PAED mappings for the unlisted codes.

No diagnosis should be altered to fit a tariff. The provisional entries remain subject to clinical coding review and NHIA clarification where necessary. This is a diagnosis-to-G-DRG mapping decision, not a declaration that the underlying condition or necessary care is excluded from NHIS benefits.

No mapping arrays, tariff amounts, procedure mappings, resolver logic, diagnosis catalogue records or live database records were changed in this documentation-only pass.

Source: NHIA, *Tariffs Operation Manual v2022*, Annex C, Adult Medicine MEDI04, MEDI06 and MEDI07 (printed page 104 and following), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.





## Annex C verification pass — neonatal, ophthalmic, orthopaedic and injury review batch 11 (7 December 2026)

This pass checked the remaining provisional diagnoses below against the relevant PAED, OPHT, ORTH and PSUR tables in NHIA Tariffs Operation Manual v22, Annex C. A diagnosis code mentioned as an indication for a particular procedure is not an automatic diagnosis-only inpatient mapping.

### Neonatal diagnoses

| ICD-10 | Diagnosis | Annex C finding | Outcome |
|---|---|---|---|
| P28.9 | Respiratory condition of newborn, unspecified | No exact P28.9 entry identified in the reviewed PAED neonatal tables. PAED12 covers specified neonatal respiratory conditions, including P21 birth asphyxia; it does not establish P28.9. | Retain provisional OPD fallback only |
| P70.4 | Other neonatal hypoglycaemia | No exact P70.4 entry identified in the reviewed PAED neonatal tables. PAED07 lists E88.9, E70.0 and E74.2; PAED02/03 diabetes codes do not establish a P70.4 mapping. | Retain provisional OPD fallback only |

### Ophthalmology

| ICD-10 | Diagnosis | Annex C finding | Outcome |
|---|---|---|---|
| H33.2 | Serous retinal detachment | No exact H33.2 entry identified in the reviewed OPHT tables. OPHT12 is incision and curettage of eyelid and lists H00.19 (chalazion), not retinal detachment. | Retain provisional OPD fallback only; do not seed OPHT12A/OPHT12C from H33.2 |

### Orthopaedics and injury

| ICD-10 | Diagnosis | Annex C finding | Outcome |
|---|---|---|---|
| M54.9 | Dorsalgia, unspecified | Not listed in ORTH24. ORTH24 is conservative management of head/spinal injuries and lists S00, S09, S02, T08 and T09. | Retain provisional OPD fallback only |
| M79.9 | Soft tissue disorder, unspecified | No exact M79.9 entry identified in the reviewed ORTH tables. | Retain provisional OPD fallback only |
| S13.4 | Sprain and strain of cervical spine | Not listed in ORTH24; the table's spinal injury codes are T08/T09 and specified head injury codes. | Retain provisional OPD fallback only |
| S16 | Injury of muscle and tendon at neck level | Not listed in ORTH24. | Retain provisional OPD fallback only |
| T14.9 | Injury, unspecified | Annex C lists T14.9 under PSUR22 for change of dressing, not ORTH24. The manual separately identifies outpatient change-of-dressing/wound-dressing tariffs (ZOOM05/ZOOM07). A completed dressing procedure, age and applicable setting must determine the relevant procedure G-DRG; the diagnosis alone must not assign PSUR22 or another surgical tariff. | Do not seed ORTH24 from T14.9; retain provisional status pending procedure-specific resolver review |

### Skin malignancy

| ICD-10 | Diagnosis | Annex C finding | Outcome |
|---|---|---|---|
| C44.9 | Malignant neoplasm of skin, unspecified | No exact C44.9 entry identified in the reviewed MEDI18/PAED26 diagnosis tables. The benefit-package exclusion rules for cancer treatment are a separate coverage decision and must not be inferred solely from a diagnosis-to-G-DRG lookup. | Retain provisional OPD fallback only pending NHIA/benefit clarification |

### Seeding safeguard

These entries are marked provisional in `diagnosisGdrgLink.ts`. The current `getSeedableDiagnosisGdrgCodes()` deliberately omits all non-OPDC links for provisional entries and seeds only the safe OPD fallbacks. Therefore, the draft candidate codes currently present on these records are not seeded as active inpatient/specialty links. Keep this safeguard in place until exact-code and procedure conditions are confirmed.

The NHIA manual states that the core G-DRG is determined by the dominant procedure when a procedure was performed; otherwise the primary diagnosis is used. Accordingly, a procedure indication such as T14.9 under PSUR22 must not be converted into an automatic diagnosis-only procedure claim.

No mapping arrays, tariff amounts, procedure mappings, resolver logic, diagnosis catalogue records or live database records were changed in this documentation-only pass.

Sources:
- NHIA, *Tariffs Operation Manual v2022*, Annex C, PAED neonatal tables, printed pages 131–132; OPHT tables, printed page 119; ORTH24, printed page 126; PSUR22, printed page 129: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- NHIA, *Tariffs Operation Manual v2022*, sections 3.2 and 7.4–7.5: outpatient wound dressing/change-of-dressing G-DRGs and rule that a performed procedure determines the core G-DRG: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.





## Annex C verification pass — respiratory and gastrointestinal review batch 12 (7 December 2026)

This pass reviewed remaining provisional respiratory and gastrointestinal diagnoses against the exact ICD-10 entries in NHIA Tariffs Operation Manual v22, Annex C. The adult MEDI22 table lists J45, J40, J41, J42, J43 and J44; the MEDI23/24/25/26 tables list their own specific diagnosis codes. Similar organ-system or symptom descriptions do not establish an automatic mapping.

### Respiratory diagnoses

| ICD-10 | Diagnosis | Annex C finding | Outcome |
|---|---|---|---|
| J11.1 | Influenza with other respiratory manifestations | No exact J11.1 entry identified in the reviewed MEDI22/PAED30/PAED39 rows. | Retain provisional OPD fallback only |
| J22 | Unspecified acute lower respiratory infection | No exact J22 entry identified in the reviewed MEDI22/PAED30/PAED39 rows. | Retain provisional OPD fallback only |
| J30 | Vasomotor and allergic rhinitis | No exact J30 entry identified in the reviewed MEDI22/PAED30/PAED39 rows. | Retain provisional OPD fallback only |
| J30.4 | Allergic rhinitis, unspecified | No exact J30.4 entry identified in the reviewed MEDI22/PAED30/PAED39 rows. | Retain provisional OPD fallback only |
| J91 | Pleural effusion in conditions classified elsewhere | No exact J91 entry identified in the reviewed MEDI22/PAED30/PAED39 tables. A separate procedure indication for pleural drainage/chest tube must not be inferred from this code alone. | Retain provisional OPD fallback only; procedure tariff only from completed applicable procedure |
| J96.9 | Respiratory failure, unspecified | No exact J96.9 entry identified in the reviewed MEDI22/PAED30/PAED39 rows. | Retain provisional OPD fallback only |

The adult MEDI22 table specifically lists obstructive airway disease codes J45, J40, J41, J42, J43 and J44. The manual's PAED30/PAED39 tables similarly list specific respiratory diagnoses, including J21/J21.9, J40/J41, J01, J32, J18.9 and J12 where applicable. These exact entries do not establish J11.1, J22, J30/J30.4, J91 or J96.9.

### Gastrointestinal and hepatobiliary diagnoses

| ICD-10 | Diagnosis | Annex C finding | Outcome |
|---|---|---|---|
| K21.0 | Gastro-oesophageal reflux disease with oesophagitis | K21.9 appears in a paediatric surgery procedure indication; it is not an exact K21.0 adult MEDI26 diagnosis mapping. | Retain provisional OPD fallback only |
| K29.0 | Acute gastritis | Not listed in the reviewed MEDI26 table. MEDI26 lists K27, A06, K52, B83.9, B89, R10.4, K30 and K86.1. | Retain provisional OPD fallback only |
| K29.5 | Chronic gastritis, unspecified | Not listed in the reviewed MEDI26 table. | Retain provisional OPD fallback only |
| K76.8 | Other specified diseases of liver | Not listed in the reviewed MEDI24 liver-disease table, which lists specified hepatitis, liver failure, alcoholic/toxic liver disease, fibrosis/cirrhosis and inflammatory liver diseases. | Retain provisional OPD fallback only |
| K11.7 | Disturbances of salivary secretion | No exact K11.7 entry identified in the reviewed adult/paediatric medicine tables. | Retain provisional OPD fallback only |
| K12.1 | Other forms of stomatitis | No exact K12.1 entry identified in the reviewed adult/paediatric medicine tables. | Retain provisional OPD fallback only |

Do not generalise from K21.9 to K21.0 or from K30 (dyspepsia) to gastritis codes K29.0/K29.5. Likewise, MEDI24 liver disease entries do not automatically include every K76 subcode.

### Seeding safeguard

All candidates remain marked provisional in `diagnosisGdrgLink.ts`. The current `getSeedableDiagnosisGdrgCodes()` omits non-OPDC links for provisional entries and retains safe OPD fallbacks. No unsupported inpatient or specialty link is activated by this review.

No mapping arrays, tariff amounts, procedure mappings, resolver logic, diagnosis catalogue records or live database records were changed in this documentation-only pass.

Sources:
- NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI22–MEDI26 tables (printed pages 107–109): https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- NHIA, *Tariffs Operation Manual v2022*, Annex C, PAED30/PAED39 tables (printed pages 133–134): https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- NHIA, *Tariffs Operation Manual v2022*, section 3.6, MEDI26 additions for dyspepsia and chronic pancreatitis: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.





## Annex C verification pass — additional infectious-disease review batch 13 (7 December 2026)

This pass checked the remaining provisional communicable/infectious diagnoses against the adult MEDI30 systemic-infection table and related MEDI23/MEDI31 and PAED38/PAED39 entries in NHIA Tariffs Operation Manual v22, Annex C.

| ICD-10 | Diagnosis group | Exact-code finding | Outcome |
|---|---|---|---|
| A20.9 | Plague, unspecified | No exact A20.9 entry identified. A20.3 appears in the adult MEDI30 continuation, but that does not validate A20.9. | Retain provisional OPD fallback only |
| A21.9 | Tularemia, unspecified | No exact A21.9 entry identified. | Retain provisional OPD fallback only |
| A22.9 | Anthrax, unspecified | No exact A22.9 entry identified. | Retain provisional OPD fallback only |
| A23.9 | Brucellosis, unspecified | No exact A23.9 entry identified. | Retain provisional OPD fallback only |
| A38 | Scarlet fever | No exact A38 entry identified. | Retain provisional OPD fallback only |
| B06.9 | Rubella without complication | No exact B06.9 entry identified in the reviewed systemic/localised infection tables. | Retain provisional OPD fallback only |
| B27.9 | Infectious mononucleosis, unspecified | No exact B27.9 entry identified. | Retain provisional OPD fallback only |
| A05.9 | Bacterial foodborne intoxication, unspecified | MEDI23 lists A00, A03, A04.7, A06.0, A09/A09.0 and T62.9; A05.9 is not listed. | Retain provisional OPD fallback only |
| A16.9 | Respiratory tuberculosis, unspecified | No exact A16.9 entry identified in the reviewed MEDI30/PAED38 tables. | Retain provisional OPD fallback only |
| A17.9 | Tuberculosis of nervous system, unspecified | No exact A17.9 entry identified. Preserve the separately verified A17.0 mapping; do not generalise it to A17.9. | Retain provisional OPD fallback only |
| A49.9 | Bacterial infection, unspecified | No exact A49.9 entry identified. Do not substitute the specific septicaemia entries A40/A41 or A41.9. | Retain provisional OPD fallback only |
| B34.9 | Viral infection, unspecified | No exact B34.9 entry identified. | Retain provisional OPD fallback only |
| B55.9 | Leishmaniasis, unspecified | No exact B55.9 entry identified. | Retain provisional OPD fallback only |
| B57 | Chagas disease | No exact B57 entry identified. | Retain provisional OPD fallback only |
| B59 | Pneumocystosis | No exact B59 entry identified. | Retain provisional OPD fallback only |
| B60 | Other protozoal diseases | No exact B60 entry identified. | Retain provisional OPD fallback only |

### Exact entries preserved

- Adult MEDI30 explicitly includes A20.3 in its continuation, A35, A01/A01.0, A40/A41/A41.9 and other named diagnoses. This does not authorise broad mapping of all codes in the same ICD chapter.
- Adult MEDI23 includes its specified diarrhoea/vomiting and food-poisoning codes; A05.9 is not among the listed entries.
- A17.0 remains a separately verified adult MEDI10A / paediatric PAED18C diagnosis. Do not generalise this to A17.9.
- Previously reviewed provisional TB codes remain provisional until exact code support is identified.

All candidates remain provisional. The current seeding helper excludes non-OPDC candidate links for provisional mappings, so this documentation pass does not activate unsupported inpatient G-DRGs.

No mapping arrays, tariff amounts, procedure mappings, resolver logic, diagnosis catalogue records or live database records were changed in this documentation-only pass.

Source: NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI23/MEDI30 and paediatric PAED38/PAED39 tables (printed pages 108–110 and 132–134), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.





## Annex C verification pass — symptoms, history/status and family-planning review batch 14 (7 December 2026)

This pass reviewed provisional symptom/sign and history/status codes, plus selected family-planning/encounter codes, against NHIA Tariffs Operation Manual v22, Annex C and the 2022 family-planning G-DRG additions.

| ICD-10 | Description | Annex C finding | Outcome |
|---|---|---|---|
| R09.8 | Other specified symptoms/signs involving circulatory and respiratory systems | No exact R09.8 entry identified in the reviewed tables. | Retain OPDC06A/OPDC06C fallback only |
| R23.8 | Other skin changes | No exact R23.8 entry identified. Do not generalise from R21, which is listed in the MEDI30 continuation. | Retain OPD fallback only |
| R25 | Abnormal involuntary movements | No exact R25 entry identified. | Retain OPD fallback only |
| R32 | Unspecified urinary incontinence | No exact R32 entry identified. | Retain OPD fallback only |
| R63.4 | Abnormal weight loss | No exact R63.4 entry identified. | Retain OPD fallback only |
| R63.5 | Abnormal weight gain | No exact R63.5 entry identified. | Retain OPD fallback only |
| R03.0 | Elevated blood-pressure reading without diagnosis of hypertension | No exact R03.0 entry identified. Do not substitute the hypertension diagnosis codes. | Retain OPD fallback only |
| R12 | Heartburn | No exact R12 entry identified. MEDI26 includes R10.4 (other/unspecified abdominal pain) and K30 (dyspepsia), not R12. | Retain OPD fallback only |
| Z86.1 | Personal history of infectious/parasitic disease | No exact Z86.1 entry identified; a history code must not automatically be treated as an active inpatient condition. | Retain OPD fallback only |
| Z30.0 | General contraceptive counselling/advice | No exact Z30.0 diagnosis entry identified in Annex C. The manual introduced specific family-planning service G-DRGs (ZOOM10–ZOOM13) for IUD, implant and injectable services. | Keep OPD fallback; use the relevant family-planning service/procedure G-DRG only when that service was actually delivered and documented |
| Z30.4 | Surveillance of contraceptive drugs | No exact Z30.4 diagnosis entry identified. The ZOOM family-planning service codes are not blanket diagnosis mappings. | Keep OPD fallback; select service G-DRG from actual service delivered |
| Z32.0 | Pregnancy, not confirmed | No exact Z32.0 entry identified. Do not treat a pregnancy test/confirmation encounter as ANC or as a confirmed pregnancy diagnosis solely from this code. | Retain OPD fallback only |

### Important family-planning distinction

The 2022 manual added six family-planning service G-DRGs: tubal ligation (ZOOM08), vasectomy (ZOOM09), IUD (ZOOM10), implant (ZOOM11), three-month injectable (ZOOM12) and one-month injectable (ZOOM13). These are service-based groupings. A Z30 diagnosis or counselling code alone does not prove that one of those procedures/services was performed. Select the corresponding service code only from the documented service actually delivered.

### Symptom-code safeguards

A symptom/sign may be clinically appropriate as the primary diagnosis when the clinician has not established a more specific condition. This audit does not require clinicians to invent a disease diagnosis or replace a symptom with an unsupported diagnosis. The finding is only that these exact codes have no separate inpatient grouping identified in the reviewed Annex C tables; the safe OPD fallback remains available.

All entries remain provisional. The current seed helper excludes non-OPDC candidate links for provisional mappings. No mapping arrays, tariff amounts, procedure mappings, resolver logic, diagnosis catalogue records or live database records were changed in this documentation-only pass.

Sources:
- NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI tables and family-planning service additions, sections 5.1 and Annex B, official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- NHIA, *Tariffs Operation Manual v2022*, pages 19–20 and 24–25, primary diagnosis and procedure-based G-DRG determination: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.





## Annex C verification pass — abnormal glucose code review batch 15 (7 December 2026)

| ICD-10 | Diagnosis | Annex C finding | Outcome |
|---|---|---|---|
| R73.0 | Abnormal glucose tolerance test | No exact R73.0 entry identified in the reviewed adult MEDI02/MEDI04 or paediatric PAED02/PAED04 tables. These tables list specified diabetes and other endocrine diagnoses; an abnormal glucose test result is not itself a diabetes diagnosis. | Retain provisional OPD fallback only; do not seed MEDI04A/PAED04C from R73.0 |

Do not automatically convert R73.0 to diabetes mellitus or another endocrine diagnosis. The clinician must record the diagnosis supported by the assessment and investigation results. The code remains provisional, and the current seed helper excludes its candidate non-OPDC links.

No mapping arrays, tariff amounts, procedure mappings, resolver logic, diagnosis catalogue records or live database records were changed.

Source: NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI02/MEDI04 and paediatric PAED02/PAED04 tables, official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.


## Legacy mapping verification — batch 5: meningitis and septicaemia (7 December 2026)

This pass checked nine previously seed-eligible diagnosis records against the exact adult MEDI30 and paediatric PAED38 entries in Annex C.

| ICD-10 | Existing mapping retained | Annex C basis |
|---|---|---|
| G00.9 | MEDI30A / PAED38C | The tables list G00 bacterial meningitis in both age bands. |
| G00.1 | MEDI30A / PAED38C | Within the G00 bacterial meningitis category listed in both age bands. |
| G00.2 | MEDI30A / PAED38C | Within the G00 bacterial meningitis category listed in both age bands. |
| G00.3 | MEDI30A / PAED38C | Within the G00 bacterial meningitis category listed in both age bands. |
| G03.9 | MEDI30A / PAED38C | Explicitly listed under both MEDI30 and PAED38. |
| A87.9 | MEDI30A / PAED38C | A87 viral meningitis is listed in both age-band continuation rows. |
| A40.9 | MEDI30A / PAED38C | A40 streptococcal septicaemia is listed in both age-band tables. |
| A41.0 | MEDI30A / PAED38C | A41 other septicaemia is listed in both age-band tables. |
| A41.9 | MEDI30A / PAED38C | Explicitly listed under both MEDI30 and PAED38. |

The mapping arrays and primary selections are unchanged. The records now carry explicit `status: 'verified'` and evidence notes, and a regression test protects the verified status and age-band links. This is a mapping-evidence update only: no tariff amounts, procedure mappings, resolver rules, detention fallbacks or live database records were changed.

Sources:
- NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI30 (printed pages 109–110), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- NHIA, *Tariffs Operation Manual v2022*, Annex C, paediatric PAED38 (printed pages 136–137), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.


## Legacy mapping correction — batch 6: HIV disease versus status/unspecified codes (7 December 2026)

A review of the legacy HIV-related diagnosis links found two codes that had inherited MEDI38/PAED45 disease-group links without an exact Annex C indication:

| ICD-10 | Previous links | Updated links | Annex C finding |
|---|---|---|---|
| B24 | MEDI38A / PAED45C / OPD fallbacks | OPDC06A / OPDC06C only; provisional | Annex C lists B20 and its specified B20.0–B20.9 HIV-disease subcodes under MEDI38 and PAED45, but does not list B24. |
| Z21 | MEDI38A / PAED45C / OPD fallbacks | OPDC06A / OPDC06C only; provisional | Z21 is asymptomatic HIV status, not one of the B20 disease codes listed in Annex C. |

The exact B20.0 mapping remains unchanged and is retained under MEDI38A / PAED45C. This correction does not assert that B24 or Z21 is clinically ineligible for NHIS benefits; it prevents an unsupported diagnosis-only inpatient grouping until NHIA confirms the correct treatment. The two records now remain provisional and seed only general OPD links.

A regression test protects this distinction. No tariff amounts, procedure mappings, resolver logic, detention fallbacks or live database records were changed.

Sources:
- NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI38, official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- NHIA, *Tariffs Operation Manual v2022*, Annex C, paediatric PAED45 (printed pages 138–139), same official PDF.


## Legacy mapping correction — batch 7: viral hepatitis age bands and carrier status (7 December 2026)

This pass reconciled five legacy liver-disease links against the exact adult MEDI24 and paediatric PAED32 Annex C entries.

| ICD-10 | Updated mapping | Annex C finding |
|---|---|---|
| B15.9 | MEDI24A only | Adult MEDI24 lists B15 acute hepatitis A. PAED32 does not list B15, so the previous paediatric link is removed. |
| B16.9 | MEDI24A only | Adult MEDI24 lists B16 acute hepatitis B. PAED32 does not list B16, so the previous paediatric link is removed. |
| B18.1 | MEDI24A / PAED32C | Both age-band tables list B18 chronic viral hepatitis. |
| B18.2 | MEDI24A / PAED32C | Both age-band tables list B18 chronic viral hepatitis. |
| Z22 | OPDC06A / OPDC06C only; provisional | Z22 is a carrier/status code and is not listed as a liver-disease indication in MEDI24 or PAED32. |

B15.9, B16.9, B18.1 and B18.2 now have explicit verified status and evidence notes. Z22 remains provisional and is restricted to general OPD fallback seeding; it is not converted into an active hepatitis diagnosis. No tariff amounts, procedure mappings, resolver logic, detention fallbacks or live database records were changed.

Regression coverage protects the adult-only versus dual-age-band distinctions and the Z22 safeguard.

Sources:
- NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI24 (printed page 108), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- NHIA, *Tariffs Operation Manual v2022*, Annex C, paediatric PAED32 (printed page 135), same official PDF.


## Legacy mapping correction — batch 8: malnutrition, vitamin deficiencies and obesity (7 December 2026)

This pass reconciled eleven legacy nutrition-related records against the adult MEDI04/MEDI05 and paediatric PAED04/PAED05 Annex C tables.

| ICD-10 | Updated mapping | Annex C finding |
|---|---|---|
| E43 | MEDI05A / PAED05C | Listed under both adult MEDI05 and paediatric PAED05. |
| E44.0 | PAED05C only | E44 is listed under paediatric PAED05; adult MEDI05 does not list E44. |
| E44.1 | PAED05C only | E44 is listed under paediatric PAED05; adult MEDI05 does not list E44. |
| E46 | PAED05C only | Listed under paediatric PAED05; adult MEDI05 lists E43 and E55.9 only. |
| E64.0 | PAED05C only | E64 is listed under paediatric PAED05; not listed under adult MEDI05. |
| E54 | PAED05C only | E54 (scurvy) is listed under paediatric PAED05; not listed under adult MEDI05. |
| E55.9 | MEDI05A / PAED05C | Explicitly listed under both MEDI05 and PAED05; corrected from the previous MEDI04/PAED04 assignment. |
| E50.9 | OPDC06A / OPDC06C only; provisional | Not listed in the reviewed MEDI05/PAED05 or MEDI04/PAED04 tables. |
| E52 | OPDC06A / OPDC06C only; provisional | Not listed in the reviewed MEDI05/PAED05 or MEDI04/PAED04 tables. |
| E66.9 | OPDC06A / OPDC06C only; provisional | Obesity code not listed under MEDI04 or PAED04. |
| E66 | OPDC06A / OPDC06C only; provisional | Obesity code not listed under MEDI04 or PAED04. |
| E66.0 | OPDC06A / OPDC06C only; provisional | Obesity code not listed under MEDI04 or PAED04. |

The verified records now carry explicit status and evidence notes. The five unconfirmed codes remain provisional and are excluded from automatic clinical-family seeding. This prevents a neighbouring endocrine/nutritional grouping from being treated as proof of a tariff match. No tariff amounts, procedure mappings, resolver logic, detention fallbacks or live database records were changed.

Regression coverage protects the exact age-band differences and provisional safeguards.

Sources:
- NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI04/MEDI05 (printed pages 103–104), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- NHIA, *Tariffs Operation Manual v2022*, Annex C, paediatric PAED04/PAED05 (printed page 131), same official PDF.


## Legacy mapping correction — batch 9: anaemia age-band verification and sickle-cell trait (7 December 2026)

| ICD-10 | Updated mapping | Annex C finding |
|---|---|---|
| D50.9 | MEDI06A / PAED06C | Explicitly listed under adult and paediatric anaemia groups. |
| D51.9 | MEDI06A / PAED06C | Explicitly listed under adult and paediatric anaemia groups. |
| D52.9 | MEDI06A / PAED06C | D52 folate-deficiency anaemia is listed under both adult and paediatric anaemia groups. |
| D57.3 | OPDC06A / OPDC06C only; provisional | Annex C lists D57.0 haemoglobinopathy with crisis under MEDI16/PAED24, not D57.3 sickle-cell trait. A trait code must not inherit the crisis tariff. |

The three anaemia mappings now carry explicit verified status and evidence notes. D57.3 is provisional and restricted to general OPD fallback seeding. This correction does not alter the separately verified crisis grouping for D57.0. No tariff amounts, procedure mappings, resolver logic, detention fallbacks or live database records were changed.

Sources:
- NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI06 and MEDI16 (printed pages 104 and 107), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- NHIA, *Tariffs Operation Manual v2022*, Annex C, paediatric PAED06 and PAED24 (printed pages 131 and 133), same official PDF.


## Reconciliation snapshot after legacy audit batches 5–9 — 7 December 2026

A fresh count of `diagnosisGdrgLink.ts` after PRs #964–#969 confirms 610 active mapping records across 611 catalogue codes (R99 remains intentionally excluded):

- 152 provisional records: general OPD fallback only when seeded.
- 89 records explicitly marked verified.
- 369 legacy records remain without an explicit verification status and are the next Annex C review queue.
- No duplicate mapping keys were introduced.

The detention fallback remains independent of diagnosis-link verification: observation/detention cases continue to resolve through the case-type-filtered ZOOM02 fallback. The audit PRs did not add ZOOM codes to diagnosis mappings.


## Legacy mapping verification — batch 10: sinusitis, pharyngitis and pneumonia (7 December 2026)

This pass marked four existing respiratory diagnosis mappings as explicitly verified against the adult MEDI31 and paediatric PAED39 entries in NHIA Tariffs Operation Manual v2022, Annex C.

| ICD-10 | Retained mapping | Annex C evidence |
|---|---|---|
| J01.9 | MEDI31A / PAED39C plus OPD fallbacks | Annex C lists J01 acute sinusitis in both adult MEDI31 and paediatric PAED39; J01.9 belongs to that listed ICD-10 category. |
| J32.9 | MEDI31A / PAED39C plus OPD fallbacks | J32.9 is explicitly listed in both MEDI31 and PAED39. |
| J02.9 | MEDI31A / PAED39C plus OPD fallbacks | J02.9 is explicitly listed in both MEDI31 and PAED39. |
| J18.9 | MEDI31A / PAED39C plus OPD fallbacks | J18.9 is explicitly listed in both MEDI31 and PAED39. |

The existing G-DRG arrays and primary selections were retained. The four records now carry explicit `status: 'verified'` and evidence notes, with regression coverage confirming that the seeder continues to retain the complete adult, paediatric and OPD links.

This pass does not promote neighbouring respiratory subcodes. J18.0, J18.1 and J13 remain provisional; J20.9 and J03.9 were not included in this verification batch because their exact specialty/group evidence requires a separate review. No tariff amounts, procedure mappings, resolver logic, detention fallback, diagnosis catalogue records or live database records were changed.

Sources:
- NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI31 Localised Infections (printed page 108), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- NHIA, *Tariffs Operation Manual v2022*, Annex C, paediatric PAED39 Localised Infections (printed page 137), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.

## Reconciliation snapshot after legacy mapping verification batch 10 — 7 December 2026

A fresh count after this batch records 610 active diagnosis mappings across 611 catalogue codes (R99 remains intentionally excluded):

- 152 provisional records: only general OPD fallback links are seeded.
- 93 records explicitly marked verified.
- 365 legacy records remain without an explicit verification status and are still in the Annex C review queue.
- No mapping keys or G-DRG arrays were added or removed in this batch.


## Legacy mapping verification — batch 11: ischaemic heart disease (7 December 2026)

This pass corrects six existing adult/paediatric links that were assigned to the general cardiac group MEDI07/PAED15 despite Annex C placing the ischaemic-heart-disease families in MEDI33/PAED41. It also explicitly verifies the existing I25.9 links.

| ICD-10 | Corrected/retained mapping | Annex C evidence |
|---|---|---|
| I20.9 | MEDI33A / PAED41C plus existing OPD fallbacks | I20 angina pectoris is listed under adult MEDI33 and paediatric PAED41. |
| I20.8 | MEDI33A / PAED41C | I20 family is listed under MEDI33 and PAED41. |
| I20.0 | MEDI33A / PAED41C | I20.0 unstable angina is explicitly listed under both groups. |
| I21.9 | MEDI33A / PAED41C | I21 acute myocardial infarction is listed under both groups. |
| I21.0 | MEDI33A / PAED41C | I21 family is listed under both groups. |
| I21.4 | MEDI33A / PAED41C | I21 family is listed under both groups. |
| I25.9 | MEDI33A / PAED41C plus existing OPD fallbacks | I25 chronic ischaemic heart disease is listed under both groups. |

All seven records now carry explicit `status: 'verified'` and evidence notes. The six incorrect MEDI07A/PAED15C clinical links were corrected to MEDI33A/PAED41C. Existing OPD fallback links and primary selection structure were preserved; no new mapping keys were added. The regression test checks the exact G-DRG arrays and seeder output.

This evidence supports only the I20, I21 and I25 family members listed above. It does not justify reclassifying other cardiac diagnoses (for example I50 heart failure, I48 arrhythmias, I46 cardiac arrest, or I42 cardiomyopathy) into MEDI33/PAED41. Those remain separate review candidates. No tariff amounts, procedure mappings, resolver logic, detention fallback, diagnosis catalogue records or live database records were changed.

Sources:
- NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI33 Ischaemic Heart Disease (printed page 111), official PDF: https://nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- NHIA, *Tariffs Operation Manual v2022*, Annex C, paediatric PAED41 Ischaemic Heart Disease (printed page 138), official PDF: https://nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.

## Reconciliation snapshot after legacy mapping verification batch 11 — 7 December 2026

A fresh count after this batch records 610 active diagnosis mappings across 611 catalogue codes (R99 remains intentionally excluded):

- 152 provisional records: only general OPD fallback links are seeded.
- 100 records explicitly marked verified.
- 358 legacy records remain without an explicit verification status and are still in the Annex C review queue.
- No mapping keys were added or removed; six existing incorrect clinical G-DRG assignments were corrected.


## Legacy mapping verification — batch 12: hypertension (7 December 2026)

This pass explicitly verifies three existing hypertension mappings against the adult MEDI32 and paediatric PAED40 entries in NHIA Tariffs Operation Manual v2022, Annex C.

| ICD-10 | Retained mapping | Annex C evidence |
|---|---|---|
| I10 | MEDI32A / PAED40C plus existing OPD fallbacks | I10 essential (primary) hypertension is included in adult MEDI32 and paediatric PAED40. |
| I11.9 | MEDI32A / PAED40C plus existing OPD fallbacks | I11 hypertensive heart disease is included in adult MEDI32 and paediatric PAED40. |
| I12.9 | MEDI32A / PAED40C | I12 hypertensive renal disease is included in adult MEDI32 and paediatric PAED40. |

The three existing records now carry explicit `status: 'verified'` and evidence notes. Their G-DRG arrays, primary selection (MEDI32A), and existing OPD fallback structure are retained. Regression coverage checks the exact arrays, verification status and seeder output.

This verification is limited to the I10, I11 and I12 families shown above. It does not infer mappings for I13 or other cardiovascular diagnoses. No tariff amounts, procedure mappings, resolver logic, detention fallback, diagnosis catalogue records or live database records were changed.

Sources:
- NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI32 Hypertension, official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- NHIA, *Tariffs Operation Manual v2022*, Annex C, paediatric PAED40 Hypertension, same official PDF.

## Reconciliation snapshot after legacy mapping verification batch 12 — 7 December 2026

A fresh count after batches 11–12 records 610 active diagnosis mappings across 611 catalogue codes (R99 remains intentionally excluded):

- 152 provisional records: only general OPD fallback links are seeded.
- 103 records explicitly marked verified.
- 355 legacy records remain without an explicit verification status and are still in the Annex C review queue.
- No mapping keys were added or removed in this batch; three existing records received explicit verification status and evidence notes.


## Legacy mapping correction — batch 13: general heart disease age bands (7 December 2026)

This pass reconciles the remaining general heart-disease links against the exact adult MEDI07 and paediatric PAED15 entries in NHIA Tariffs Operation Manual v2022, Annex C. Age-specific links are retained only where the corresponding diagnosis is listed for that age band.

| ICD-10 | Updated mapping | Annex C finding |
|---|---|---|
| I50.9 | MEDI07A / PAED15C | I50.9 is listed under both adult MEDI07 and paediatric PAED15. |
| I50.1 | MEDI07A only | I50.1 appears in the adult MEDI07 continuation; it is not listed in paediatric PAED15. |
| I48.9, I48.0, I48.2 | MEDI07A only | The I48 family appears in adult MEDI07; it is not listed in paediatric PAED15. |
| I42.9 | MEDI07A / PAED15C | I42 is listed in both adult MEDI07 and paediatric PAED15. |
| I09.9 | MEDI07A only | The I09 family appears in adult MEDI07; it is not listed in paediatric PAED15. |
| Q24.9 | MEDI07A / PAED15C | Q24.9 is explicitly listed in both adult MEDI07 and paediatric PAED15. |
| I46.9 | OPDC06A / OPDC06C only; provisional | I46.9 is not listed in the reviewed MEDI07 or PAED15 heart-disease entries. |
| I47.9 | OPDC06A / OPDC06C only; provisional | I47.9 is not listed in the reviewed MEDI07 or PAED15 heart-disease entries. |
| I95.9 | OPDC06A / OPDC06C only; provisional | I95.9 is not listed in the reviewed MEDI07 or PAED15 heart-disease entries. |
| R07 | OPDC06A / OPDC06C only; provisional | Chest-pain symptom code R07 is not listed as a heart-disease diagnosis in the reviewed MEDI07 or PAED15 entries. |
| Q21.0, Q21.1 | OPDC06A / OPDC06C only; provisional | The reviewed congenital-heart-disease rows list Q24.9, not Q21.0 or Q21.1. |

The verified records now carry explicit status and evidence notes. I46.9, I47.9, I95.9, R07, Q21.0 and Q21.1 remain provisional and seed only general OPD fallbacks; do not infer a diagnosis-only inpatient grouping for cardiac arrest, chest pain or unlisted congenital-heart-disease subcodes. This does not prevent a clinician from recording the actual diagnosis or a separately documented procedure from receiving its applicable procedure-based G-DRG.

Regression coverage protects the exact age-band links and verifies that provisional records seed only OPD fallbacks. The ischaemic-heart-disease mappings under MEDI33/PAED41 and the hypertension mappings under MEDI32/PAED40 are unchanged. No tariff amounts, procedure mappings, resolver logic, detention fallback, diagnosis catalogue records or live database records were changed.

Sources:
- NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI07 Heart Disease (printed pages 104–105), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.
- NHIA, *Tariffs Operation Manual v2022*, Annex C, paediatric PAED15 Heart Disease (printed page 133), same official PDF.

## Reconciliation snapshot after legacy mapping correction batch 13 — 7 December 2026

A fresh count after batches 11–13 records 610 active diagnosis mappings across 611 catalogue codes (R99 remains intentionally excluded):

- 156 provisional records: only general OPD fallback links are seeded.
- 111 records explicitly marked verified.
- 343 legacy records remain without an explicit verification status and are still in the Annex C review queue.
- No mapping keys were added or removed; existing age-inappropriate or unsupported diagnosis links were corrected.


## Legacy mapping correction — batch 14: unspecified stroke age bands (7 December 2026)

- Corrected I64 from the unsupported paediatric PAED22C link to PAED18C; adult MEDI14A remains.
- I64 is now explicitly marked verified, with MEDI14A as the primary G-DRG.
- The seed resolver continues to add the standard OPDC06A and OPDC06C fallbacks.
- Official NHIA Tariffs Operation Manual v2022, Annex C: adult MEDI14 lists I64 under stroke; paediatric PAED18 lists I64 under Non-Traumatic Coma. PAED22 does not list I64.
- No other diagnosis mapping, tariff amount, procedure mapping, resolver logic, or live database record changed.

Official manual: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf (adult MEDI14, printed page 106; paediatric PAED18, printed page 133).

### Reconciliation snapshot after batch 14

- 610 active diagnosis mappings across 611 diagnosis catalogue codes (R99 remains intentionally excluded).
- 156 provisional mappings.
- 112 explicitly verified mappings.
- 342 legacy mappings not yet individually re-verified in this audit.
- No duplicate active ICD-10 mapping keys.


## Legacy mapping verification — batch 15: neurological diagnoses (7 December 2026)

This pass reconciles selected seizure, paralytic, cerebral-palsy and consciousness diagnoses against the exact adult and paediatric Annex C rows in the NHIA Tariffs Operation Manual v2022.

| ICD-10 | Verified mapping | Annex C finding |
|---|---|---|
| G40.9, G40.3, G40.1 | MEDI12A (adult) | Adult MEDI12 lists G40 epilepsy. PAED20 lists G41 and R56.8, not G40; remove the unsupported PAED20C links. |
| R56.0 | MEDI12A (adult) | Adult MEDI12 lists R56 generally. PAED20 lists R56.8 specifically, not R56.0; remove PAED20C. |
| G80.9 | MEDI11A, MEDI14A, PAED22C | Adult MEDI11 lists G80 cerebral palsy and adult MEDI14 also lists G80; paediatric PAED22 lists G80.9. |
| G80.0, G80.1 | MEDI11A, MEDI14A (adult) | Adult MEDI11 and MEDI14 list the G80 cerebral-palsy group. PAED22 lists G80.9 specifically, not these subcodes; remove PAED19C. |
| G61.0 | MEDI11A, PAED19C | Both adult MEDI11 and paediatric PAED19 list Guillain-Barre syndrome. |
| G82.2, G82.5 | MEDI11A, PAED19C | Both age-band tables list paraplegia/tetraplegia. |
| R55 | MEDI13A, PAED21C | Syncope and collapse is listed in both adult MEDI13 and paediatric PAED21. |
| R42 | OPDC06A / OPDC06C only; provisional | R42 is listed as an indication for the ENTH21 vestibulometry procedure, not as a diagnosis-only MEDI13/PAED21 grouping. Procedure-origin G-DRG requires the completed procedure. |

The seed now marks the exact mappings above as verified, preserves the standard OPD fallback links, and leaves R42 with OPD fallback only. The primary diagnosis mapping for cerebral palsy is MEDI11A (paralytic conditions); MEDI14A remains an additional Annex C-listed adult alternative. No diagnosis is auto-added, no tariff amount or procedure mapping is changed, and no live database is seeded.

Regression coverage checks exact codes, age-band links, primary selection, verification status and provisional fallback-only seeding.

Source: NHIA, *Tariffs Operation Manual v2022*, Annex C, adult medicine MEDI11–MEDI14 (printed pages 105–106) and paediatrics PAED19–PAED22 (printed pages 132–133), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.


## Legacy mapping verification — batch 16: liver diseases (7 December 2026)

This pass reconciles existing viral-hepatitis, cirrhosis and alcoholic-liver mappings against Annex C adult MEDI24 and paediatric PAED32.

- B15.9 and B16.9 remain adult MEDI24A only; the paediatric PAED32 list does not include B15 or B16.
- B18.1 and B18.2 retain MEDI24A and PAED32C because Annex C lists B18 under both age bands.
- K74.6 retains MEDI24A and PAED32C because Annex C lists K74 under both age bands; it is now explicitly marked verified.
- K70.9 and K70.3 are corrected to adult MEDI24A only. Annex C lists K70 under adult MEDI24 but not paediatric PAED32. Unsupported PAED32C links are removed.
- K70.1 remains adult MEDI24A only and explicitly verified.

Regression coverage asserts the exact age-band links, primary group and verified status for these liver diagnoses. The source lists diagnoses at the family-code level; no unsupported subcode or paediatric mapping is inferred beyond those entries. No tariff amounts, procedure mappings, diagnosis catalogue records, resolver logic or live database records are changed.

Source: NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI24 (printed page 108) and paediatrics PAED32 (printed page 135), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.

### Reconciliation snapshot after batch 16

- 610 active diagnosis mappings across 611 catalogue codes (R99 remains intentionally excluded).
- 157 provisional mappings.
- 126 explicitly verified mappings (123 before this batch; three additional mappings verified).
- 328 legacy mappings remain without explicit verification status.
- No duplicate active ICD-10 mapping keys.

## Legacy mapping correction — batch 17: diabetes diagnosis age bands and specificity (7 December 2026)

This pass compares the existing simple and complicated diabetes diagnosis links with the exact diagnosis entries in NHIA Tariffs Operation Manual v2022, Annex C (adult medicine MEDI02–MEDI03, printed page 103; paediatrics PAED02–PAED03, printed page 130).

| ICD-10 | Updated mapping | Annex C finding |
|---|---|---|
| E10.9 | MEDI02A only, plus standard OPD fallbacks | Adult MEDI02 lists E10 insulin-dependent diabetes. PAED02 lists E10 as uncontrolled blood glucose; this is not treated as a verified match for the uncomplicated E10.9 subtype. |
| E11.9 | MEDI02A only, plus standard OPD fallbacks | Adult MEDI02 lists E11 non-insulin-dependent diabetes. PAED02 does not list E11. |
| E10.3, E10.4, E10.6, E10.1, E10.2 | OPDC06A / OPDC06C only; provisional | The reviewed MEDI03/PAED03 entries do not list these exact subcodes. MEDI03 lists specific entries including E10.5 and E14.1; no broader inference is made. |
| E11.3, E11.4, E11.6, E11.1, E11.2 | OPDC06A / OPDC06C only; provisional | The reviewed MEDI03/PAED03 entries do not list these exact subcodes. MEDI03 lists E11.5 specifically; no broader inference is made. |
| Z92.2 | OPDC06A / OPDC06C only; provisional | A history/status code, not a diabetes diagnosis listed under MEDI02 or PAED02. |

The existing unsupported PAED02C links were removed from E10.9 and E11.9; the unsupported PAED03C links were removed from the ten complicated-diabetes subcodes. Those ten complicated subcodes now retain only general OPD fallbacks pending NHIA clarification. Z92.2 was also removed from the diabetes grouping and returned to OPD fallback only. The adult MEDI02A links for E10.9 and E11.9 are explicitly marked verified. No diagnosis is auto-added, no tariff amount or procedure mapping is changed, and no live database is seeded.

Regression coverage checks exact mapping arrays, primary selections, verification status and fallback-only seeding for all 13 records.

Source: NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI02–MEDI03 (printed page 103) and paediatric PAED02–PAED03 (printed page 130), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.

### Reconciliation snapshot after batch 17

- 610 active diagnosis mappings across 611 catalogue codes (R99 remains intentionally excluded).
- 168 provisional mappings.
- 128 explicitly verified mappings.
- 315 legacy mappings remain without an explicit verification status.
- No mapping keys were added or removed; 13 existing records were corrected or explicitly verified.

## Legacy mapping verification — batch 18: thyroid diagnosis age bands (7 December 2026)

This pass reconciles selected thyroid diagnoses against NHIA Tariffs Operation Manual v2022, Annex C, adult MEDI01 and paediatric PAED01 (printed pages 103 and 130).

| ICD-10 | Updated mapping | Annex C finding |
|---|---|---|
| E01.8 | MEDI01A only, plus standard OPD fallbacks | Adult MEDI01 explicitly lists E01.8. PAED01 does not list E01.8. |
| E02 | OPDC06A / OPDC06C only; provisional | E02 is not listed in the reviewed MEDI01, MEDI04, PAED01 or PAED04 entries. |
| E03.9 | MEDI01A / PAED01C | Both adult MEDI01 and paediatric PAED01 explicitly list E03.9. |
| E03.1 | PAED01C only, plus standard OPD fallbacks | Paediatric PAED01 explicitly lists E03.1 congenital hypothyroidism; adult MEDI01 lists E03.9, not E03.1. |
| E05.9 | MEDI01A / PAED01C | Both adult MEDI01 and paediatric PAED01 explicitly list E05.9. |
| E05.0 | MEDI01A only, plus standard OPD fallbacks | Adult MEDI01 lists the E05 thyrotoxicosis/hyperthyroidism family. PAED01 lists E05.9 specifically, not E05.0. |

Unsupported paediatric links were removed from E01.8 and E05.0; the unsupported adult MEDI01A link was removed from E03.1. E02 was removed from MEDI04/PAED04 and now remains provisional with general OPD fallbacks only. The five supported records are explicitly marked verified with exact age-band links. No diagnoses are auto-added, no tariff values or procedure mappings are changed, and no live database is seeded.

Regression coverage checks exact mapping arrays, primary selections, verification status and fallback-only seeding for all six records.

Source: NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI01/04 (printed page 103) and paediatric PAED01/04 (printed page 130), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.

### Reconciliation snapshot after batch 18

- 610 active diagnosis mappings across 611 catalogue codes (R99 remains intentionally excluded).
- 169 provisional mappings.
- 133 explicitly verified mappings.
- 309 legacy mappings remain without an explicit verification status.
- No mapping keys were added or removed; six existing records were corrected or explicitly verified.

## Legacy mapping correction — batch 19: anaemia diagnosis specificity (7 December 2026)

This pass checks the existing anaemia diagnosis links against NHIA Tariffs Operation Manual v2022, Annex C: adult MEDI06 Anaemia (printed page 104) and paediatric PAED06 Anaemia (printed pages 131–132).

| ICD-10 | Updated mapping | Annex C finding |
|---|---|---|
| D50.9 | MEDI06A / PAED06C | Explicitly listed under both adult MEDI06 and paediatric PAED06. |
| D51.9 | MEDI06A / PAED06C | Explicitly listed under both adult MEDI06 and paediatric PAED06. |
| D52.9 | MEDI06A / PAED06C | The D52 folate-deficiency anaemia family is listed under both age bands. |
| D57.3 | OPDC06A / OPDC06C only; provisional | Sickle-cell trait is not the D57.0 haemoglobinopathy-with-crisis entry and must not be assigned a crisis G-DRG. |
| D64.9 | OPDC06A / OPDC06C only; provisional | Unspecified anaemia is not listed in the reviewed MEDI06/PAED06 entries. |
| D63.8 | OPDC06A / OPDC06C only; provisional | Anaemia in other chronic diseases is not listed in the reviewed MEDI06/PAED06 entries. |

The existing D64.9 and D63.8 provisional inpatient MEDI06A/PAED06C links were removed; both now seed only general OPD fallbacks pending NHIA clarification. D57.3 remains OPD-only and is not treated as a sickle-cell crisis. The explicitly listed D50.9, D51.9 and D52.9 mappings remain verified across adult and paediatric age bands. No diagnoses are auto-added, no tariff values or procedure mappings are changed, and no live database is seeded.

Regression coverage protects the exact mappings and ensures unspecified anaemia and sickle-cell trait do not receive unsupported inpatient links.

Source: NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI06 (printed page 104) and paediatric PAED06 (printed pages 131–132), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.

### Reconciliation snapshot after batch 19

- 610 active diagnosis mappings across 611 catalogue codes (R99 remains intentionally excluded).
- 169 provisional mappings.
- 133 explicitly verified mappings.
- 309 legacy mappings remain without an explicit verification status.
- No mapping keys were added or removed; two provisional records had unsupported inpatient links removed.

## Legacy mapping correction — batch 20: renal diagnosis specificity and dialysis status (7 December 2026)

This pass compares renal diagnosis links with NHIA Tariffs Operation Manual v2022, Annex C: adult MEDI19–MEDI21 (printed pages 107–108) and paediatric PAED27–PAED29 (printed pages 133–134).

| ICD-10 | Updated mapping | Annex C finding |
|---|---|---|
| N00.9 | MEDI19A / PAED27C | N00 acute nephritic syndrome is listed under both adult MEDI19 and paediatric PAED27. |
| N04.9 | MEDI19A / PAED27C | N04 nephrotic syndrome is listed under both adult MEDI19 and paediatric PAED27. |
| N10 | MEDI19A only | Adult MEDI19 explicitly lists N10 acute tubulo-interstitial nephritis; paediatric PAED27 lists N00 and N04, not N10. |
| N18.1–N18.5 | OPDC06A / OPDC06C only; provisional | These CKD stage subcodes are not listed in the reviewed MEDI19/20/21 or PAED27/28/29 diagnosis entries. Stage 5 alone does not establish dialysis. |
| N17.9 | OPDC06A / OPDC06C only; provisional | Adult MEDI20 is renal failure without dialysis and MEDI21 is with dialysis; paediatric PAED29 is with dialysis. N17.9 alone does not establish which care pathway occurred. |

The unsupported MEDI19/20/21 and PAED27/28/29 links were removed from N18.1–N18.5; those CKD-stage records now remain provisional with general OPD fallbacks only. N17.9 also remains provisional until dialysis status is documented, rather than automatically selecting a dialysis or non-dialysis tariff. N10 was corrected from general localised-infection groups to adult MEDI19 only. N00.9 and N04.9 retain verified adult and paediatric MEDI19/PAED27 links. No diagnoses are auto-added, no tariff values or procedure mappings are changed, and no live database is seeded.

Regression coverage checks exact renal links and ensures CKD stage or an unspecified acute renal failure code alone does not trigger a dialysis tariff.

Source: NHIA, *Tariffs Operation Manual v2022*, Annex C, adult MEDI19–MEDI21 (printed pages 107–108) and paediatric PAED27–PAED29 (printed pages 133–134), official PDF: https://www.nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.

### Reconciliation snapshot after batch 20

- 610 active diagnosis mappings across 611 catalogue codes (R99 remains intentionally excluded).
- 175 provisional mappings.
- 136 explicitly verified mappings.
- 300 legacy mappings remain without an explicit verification status.
- No mapping keys were added or removed; nine existing records were corrected or explicitly verified.

## Legacy mapping correction — batch 21: digestive diagnosis specificity and age bands (7 December 2026)

This pass reconciles selected digestive diagnoses against NHIA Tariffs Operation Manual v2022, Annex C: adult MEDI25–MEDI26 (printed page 108) and paediatric PAED33–PAED34 (printed page 135), plus section 3.6 (printed page 10) for the added adult dyspepsia and chronic-pancreatitis diagnoses.

| ICD-10 | Updated mapping | Annex C finding |
|---|---|---|
| K27.9 | MEDI26A / PAED34C | K27 peptic ulcer is explicitly listed in adult MEDI26 and paediatric PAED34. |
| K25.9, K26.9 | OPDC06A / OPDC06C only; provisional | The reviewed entries list K27, not K25 gastric ulcer or K26 duodenal ulcer. Do not broaden the K27 entry to adjacent ulcer codes. |
| K50.9, K51.9, K58 | MEDI25A only | Crohn disease, ulcerative colitis and irritable bowel syndrome are explicitly listed under adult MEDI25. They are not listed in paediatric PAED33. |
| K86.1 | MEDI26A only | Section 3.6 explicitly adds chronic pancreatitis to adult MEDI26; no paediatric addition is stated. |
| K85.9 | ASUR18A candidate retained; OPD fallbacks; provisional | The manual's MEDI26 addition is chronic pancreatitis, not acute pancreatitis. ASUR18A remains procedure-dependent and cannot be selected from diagnosis alone. |
| K21.0, K29.0, K29.5 | OPDC06A / OPDC06C only; provisional | The manual lists dyspepsia, not reflux oesophagitis or gastritis. K21.9's paediatric PSUR14 entry is a procedure indication, not a medical diagnosis mapping. |
| K76.0, K76.8, K76.9 | OPDC06A / OPDC06C only; provisional | These K76 subcodes are not listed in the reviewed adult MEDI24 or paediatric PAED32 diagnosis entries. |

The existing incorrect MEDI25/PAED33 links were removed from K25.9, K26.9 and K27.9; K27.9 now uses the exact MEDI26/PAED34 pair. K50.9, K51.9 and K58 were corrected from MEDI26/PAED34 to adult MEDI25 only. K86.1 was corrected to adult MEDI26 only. K85.9 no longer receives a medical or paediatric non-specific abdominal grouping; its ASUR18A candidate is guarded by the resolver's procedure-origin requirement. K21.0 and gastritis K29 codes remain provisional OPD-only. Unlisted K76 subcodes no longer inherit the broad liver disease groups. No diagnosis is auto-added and no tariff value or procedure tariff is changed.

Regression coverage checks all 14 exact mappings, provisional fallback behavior, and that K85.9 cannot select ASUR18A from a diagnosis link alone.

Sources: NHIA, *Tariffs Operation Manual v2022*, section 3.6 (printed page 10); Annex C adult MEDI25–MEDI26 (printed page 108); paediatric PAED33–PAED34 (printed page 135). Official PDF: https://nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.

### Reconciliation snapshot after batch 21

- 610 active diagnosis mappings across 611 catalogue codes (R99 remains intentionally excluded).
- 180 provisional mappings.
- 141 explicitly verified mappings.
- 290 legacy mappings remain without an explicit verification status.
- No mapping keys were added or removed; 14 existing records were corrected or explicitly verified.


## Legacy mapping correction — batch 22: skin conditions and localised infections (7 December 2026)

This pass reconciles selected skin and localised-infection diagnoses against NHIA Tariffs Operation Manual v2022, Annex C: adult MEDI18 (printed page 107), adult MEDI31 (printed page 110), paediatric PAED26 (printed page 134), and paediatric PAED39 (printed page 137).

| ICD-10 | Updated mapping | Annex C finding |
|---|---|---|
| L01.0 | PAED39C only for age <12; provisional-free verified paediatric link | PAED39 explicitly lists L01 impetigo; adult MEDI31 does not list L01. |
| L02.9 | OPDC06A / OPDC06C only; provisional | Skin abscess L02.9 is not explicitly listed in the reviewed groups. |
| L03.1, L03.2, L03.9 | MEDI31A / PAED39C | L03 cellulitis is explicitly listed in adult MEDI31 and paediatric PAED39. |
| B00.9, B02.9 | MEDI31A / PAED39C | B00 herpes simplex and B02 herpes zoster are explicitly listed in adult MEDI31 and paediatric PAED39. |
| B35.0, B35.3, B35.4, B36.0, B85.2, B86, B37.3, B37.9 | OPDC06A / OPDC06C only; provisional | These specific fungal, parasitic and candidiasis codes are not explicitly listed in the reviewed skin/localised-infection groups. Do not infer STD grouping for candidiasis from the general section 3.6 note. |
| L20.9, L25.9, L40.9, L50.9, L70.0, L29.9 | OPDC06A / OPDC06C only; provisional | These specific diagnoses are not the exact diagnoses listed in MEDI18/PAED26 or MEDI31/PAED39. |
| L23.9 | PAED26C only for age <12, plus OPD fallbacks | PAED26 explicitly lists L23.9; adult MEDI31 does not. |
| L30.9 | MEDI18A / PAED26C | Severe eczema is explicitly listed in adult MEDI18 and paediatric PAED26. |
| L89.9, L97 | OPDC06A / OPDC06C only; provisional | MEDI35 lists L98.4 chronic skin ulcer, not pressure-ulcer L89.9 or lower-limb-ulcer L97. |

The unsupported MEDI18/PAED26 links were removed from L01.0, L02.9, L20.9, L25.9, L40.9, L50.9, and L70.0. B00.9 and B02.9 were corrected to the exact MEDI31/PAED39 herpes simplex and zoster links. The unsupported MEDI18/PAED26 links were also removed from the reviewed dermatophyte, pityriasis, scabies, pediculosis and candidiasis codes; these remain provisional OPD-only. L01.0 now uses the paediatric PAED39 link documented for impetigo. The incorrect MEDI18/PAED26 links were removed from L03.1; all three L03 cellulitis entries now match MEDI31/PAED39. L23.9 retains PAED26 but no longer inherits adult MEDI31. Pressure and lower-limb ulcer links were removed because the reviewed MEDI35 entry is L98.4, not L89.9 or L97. No surgical burn mappings were changed: T20/T22 remain outside this diagnosis-only review, and a procedure-based burn pathway must not be inferred from the separate T30.0 medicine-group entry. No diagnoses are auto-added, no tariff values or procedure mappings are changed, and no live database is seeded.

Regression coverage checks exact age-band links, provisional OPD-only fallbacks, and the existing L30.9 verified mapping.

Sources: NHIA, *Tariffs Operation Manual v2022*, Annex C adult MEDI18 (printed page 107), adult MEDI31 (printed page 110), paediatric PAED26 (printed page 134), paediatric PAED39 (printed page 137), official PDF: https://nhis.gov.gh/files/TARIFFS%20OPERATION%20MANUAL%20v22.pdf.

### Reconciliation snapshot after batch 22

- 610 active diagnosis mappings across 611 catalogue codes (R99 remains intentionally excluded).
- 197 provisional mappings.
- 147 explicitly verified mappings.
- 267 legacy mappings remain without an explicit verification status.
- No mapping keys were added or removed; 14 existing records were corrected or explicitly verified.
