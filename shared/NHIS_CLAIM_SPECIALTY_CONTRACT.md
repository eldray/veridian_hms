# NHIS claim specialty contract

This is the cross-layer contract mirrored by the frontend claim editor, backend claim finalizer, CLAIM-it pre-flight validator and XML builder.

## Recognised MDCs

The 2026 tariff schedule index lists 15 MDCs: ASUR, DENT, ENTH, INVE, MEDI, OBGY, ONNU, OPDC, OPHT, ORTH, NSUR, PAED, PSUR, RSUR and ZOOM.

- ONNU: Oncology and Nuclear Medicine.
- NSUR: Neurosurgery.
- INVE: investigation specialty reserved for diagnostic (DIA) claims.
- OPDC: outpatient scheme specialty.
- ZOOM: detention specialty.

The public NHIA XML interface document remains v8.6 and does not list the later ONNU/NSUR MDCs in its older rule 271 table. Treat the 2026 tariff schedule as the current MDC catalogue, but confirm any new XML acceptance rule with NHIA/CLAIM-it before production submission.

## Facility eligibility

Veridian defaults to PRIMARY accreditation:
- ONNU is not enabled for primary facilities.
- NSUR is blocked unless the exact G-DRG code has written NHIA approval and is listed in `NHIS_PRIMARY_NSUR_GDRG_CODES`.
- The browser mirrors these settings through `VITE_NHIS_FACILITY_LEVEL` and `VITE_NHIS_PRIMARY_NSUR_GDRG_CODES`.
- The current Fuo private-primary tariff file contains no ONNU or NSUR tariff rows. Do not invent tariff amounts or codes.

## Claim structure

- OPD reports exactly one specialty: OPDC.
- IPD reports exactly one eligible clinical specialty from its principal G-DRG.
- DIA reports exactly one specialty: INVE; it requires at least one INVE investigation G-DRG and carries no diagnosis, procedure, medicine or principal clinical G-DRG.
- OPD/IPD investigations remain bundled; they are not sent as separate investigation lines.
- OPD/IPD each carry exactly one principal service G-DRG.
- MEDI/INVE claims cannot carry procedure lines.
- A standalone diagnostic attendance is generated as DIA only when no diagnosis, procedure, medicine, family-planning service or other rendered service exists. Never auto-add a diagnosis to make the claim pass.

## References

- NHIA revised tariff rollout: https://www.nhis.gov.gh/News/nhia-starts-partial-implementation-of-revised-service-tariffs-6434
- 2026 tariff schedule index (secondary reference): https://www.digitrusthms.com/resources/g-drg-codes-explained/
- NHIA e-claims XML v8.6: https://www.nhis.gov.gh/files/NHIA%20Standardized%20e-claims%20interface%28XML%29%20v8.6.pdf
- NHIA Diagnostic Centre tariff: https://nhis.gov.gh/files/Tariff%20for%20Diagnostic%20Centre.pdf
