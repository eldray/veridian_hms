# NHIS CLAIM-it specialty and service validation

Last reviewed: 7 December 2026.

## Official e-claims XML rules

Source: NHIA, *Standardized e-claims interface for health providers' Hospital Information Systems, XML Methodology, version 8.6*, document history dated 25 August 2018. Official copy:
https://www.nhis.gov.gh/files/NHIA%20Standardized%20e-claims%20interface%28XML%29%20v8.6.pdf

The current NHIA downloads page continues to list this XML v8.6 document:
https://nhis.gov.gh/downloads

Relevant validation rules:

| Rule | Requirement |
|---|---|
| 240 | A diagnostic (DIA) claim must contain at least one investigation. |
| 241 | OPD and IPD claims must not contain investigation lines. |
| 242–243 | OPD and IPD claims must each specify exactly one principal service G-DRG. |
| 267–269 | A DIA claim must not contain a procedure, diagnosis or medicine. |
| 270 | A claim whose specialty is INVE or MEDI must not contain procedures. |
| 271 | OPD/IPD specialty values: ASUR, DENT, ENTH, MEDI, OBGY, OPDC, OPHT, ORTH, PAED, PSUR, RSUR and ZOOM. |
| 272 | A DIA claim's specialty must be INVE. |
| 280 | Each investigation G-DRG must belong to the INVE specialty. |
| 294–295 | Every claim has exactly one specialty; accepted values include INVE and the OPD/IPD values above. |
| 296 | OPD/IPD claims must specify exactly one type of attendance. |

Implementation notes:
- INVE is deliberately not offered as an ordinary OPD/IPD specialty. It is assigned automatically to DIA claims.
- ZOOM is accepted as an OPD/IPD specialty.
- OPD claims continue to report OPDC; IPD claims report one clinical specialty. OPD/IPD claims also carry exactly one principal service G-DRG.
- Diagnostic claims carry one full INVE investigation G-DRG per investigation, no principal outpatient/inpatient G-DRG, and no diagnosis/procedure/medicine lines. The NHIA Diagnostic Centre tariff includes both letter-suffixed codes (for example INVE52D and INVE30E) and three-digit codes (for example INVE125 and INVE149); both forms are valid investigation G-DRGs. Official tariff: https://nhis.gov.gh/files/Tariff%20for%20Diagnostic%20Centre.pdf
- The XML builder, CLAIM-it pre-flight validator, claim finalization service, claim editor and claim PDF must apply the same distinction.

## 2026 tariff MDC additions: ONNU and NSUR

The August 2026 revised tariff schedule index (Version 7, dated 25 September 2026) lists 15 MDCs, including:
- ONNU — Oncology and Nuclear Medicine
- NSUR — Neurosurgery

NHIA announced the revised tariff rollout in August 2026. The publicly listed XML interface document remains v8.6 and its rule 271 table predates these two MDCs. Until NHIA publishes a newer XML interface specification, this implementation accepts ONNU and NSUR in the 2026 specialty registry and G-DRG enum while retaining the published v8.6 validation rules for DIA/INVE and OPD/IPD structure.

Facility eligibility is separate from specialty recognition. Veridian defaults to PRIMARY. ONNU is rejected for primary facilities. NSUR is rejected unless the exact submitted NSUR G-DRG is explicitly whitelisted after NHIA confirmation. The frontend must mirror backend settings with `VITE_NHIS_FACILITY_LEVEL` and `VITE_NHIS_PRIMARY_NSUR_GDRG_CODES`; the backend uses `NHIS_FACILITY_LEVEL` and `NHIS_PRIMARY_NSUR_GDRG_CODES`. The current Fuo private-primary tariff file has no ONNU or NSUR tariff rows, so no such claim can be priced here. No ONNU/NSUR tariff amounts or G-DRG rows have been fabricated.

### Facility-level eligibility implemented in Veridian

The application retains ONNU and NSUR in the national specialty/G-DRG registry so the catalogue can be expanded without a schema redesign. Claim eligibility is separate and defaults to Fuo's PRIMARY facility level:

- PRIMARY: ONNU is blocked. NSUR is blocked unless the exact G-DRG code is explicitly allowlisted after NHIA confirmation. No primary NSUR codes are allowlisted yet because the exact four codes have not been verified against an official NHIA schedule.
- SECONDARY and TERTIARY: ONNU and NSUR are recognised by the specialty validator. Pricing still requires the facility's applicable tariff rows.
- Backend configuration: `NHIS_FACILITY_LEVEL=PRIMARY|SECONDARY|TERTIARY`; optional `NHIS_PRIMARY_NSUR_GDRG_CODES=NSURxxA,NSURxxB` (only exact NHIA-confirmed codes).
- Frontend picker configuration must match: `VITE_NHIS_FACILITY_LEVEL` and, if applicable, `VITE_NHIS_PRIMARY_NSUR_GDRG_CODES`. The picker hides ONNU at primary level and only shows NSUR when a primary-level code has been configured.
- The backend independently enforces facility eligibility during claim finalization, CLAIM-it preflight and manual XML validation. Frontend visibility is not treated as a security or billing control.

When NHIA confirms the exact primary-level NSUR G-DRGs or Fuo's accreditation changes, update the allowlist/facility level and add the corresponding tariff rows. Do not infer eligibility from the existence of a specialty prefix alone.

Sources:
- NHIA announcement of revised tariff implementation: https://www.nhis.gov.gh/News/nhia-starts-partial-implementation-of-revised-service-tariffs-6434
- 2026 schedule index showing the 15 MDCs and Version 7 date: https://www.digitrusthms.com/resources/g-drg-codes-explained/
- Public NHIA downloads page (still listing XML v8.6): https://nhis.gov.gh/downloads

## Free Primary Healthcare (FPHC) is not a specialty

NHIA's CLAIM-it Android release notes published for the 9 November 2026 app update mention “Updates for Free Primary Healthcare (FPHC) attendance”. This is an attendance/programme workflow update, not evidence of a new clinical specialty code.

NHIA's FPHC programme information distinguishes:
- preventive and promotive FPHC services, funded through a population-based payment model rather than individual service-by-service NHIS claims; and
- curative services, which continue through the NHIS claims system.

The FPHC/OTAC/NeHFAMS attendance verification flow must therefore not be represented by inventing an FPHC specialty or silently converting an FPHC encounter into a DIA claim. OTAC authenticates an attendance and NeHFAMS issues the CCC; neither is a specialty code.

Sources:
- NHIA CLAIM-it app release notes: https://play.google.com/store/apps/details?id=com.sidrid.claimit
- NHIA, “NHIA Builds Staff Capacity on Digital Innovations and M&E Framework for Free Primary Healthcare Rollout”: https://www.nhis.gov.gh/News/nhia-builds-staff-capacity-on-digital-innovations-and-m-and-e-framework-for-free-primary-healthcare-rollout-6190
- NHIA, “NHIA Releases GH¢35.1 million for Free Primary Healthcare Services” (15 August 2026): https://www.nhis.gov.gh/News/nhia-releases-gh%C2%A235.1-million-for-free-primary-healthcare-services-6435

No new FPHC-specific XML field, attendance code, or claim-specialty code has been implemented from the app-store release note alone. That requires the technical attendance/API specification supplied to providers.
