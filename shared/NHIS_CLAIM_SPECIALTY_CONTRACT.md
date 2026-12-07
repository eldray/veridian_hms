# NHIS claim specialty contract

This shared contract is validated alongside both frontend and backend code. Changes here trigger the full cross-stack validation suite.

This is the cross-layer contract mirrored by the frontend claim editor, backend claim finalizer, CLAIM-it pre-flight validator and XML builder.

## Recognised MDCs

The 2026 tariff schedule index lists 15 MDCs: ASUR, DENT, ENTH, INVE, MEDI, OBGY, ONNU, OPDC, OPHT, ORTH, NSUR, PAED, PSUR, RSUR and ZOOM.

- ONNU: Oncology and Nuclear Medicine.
- NSUR: Neurosurgery.
- INVE: investigation specialty reserved for diagnostic (DIA) claims.
- OPDC: outpatient scheme specialty.
- ZOOM: detention specialty.

The public NHIA XML interface document remains v8.6 and does not list the later ONNU/NSUR MDCs in its older rule 271 table. Treat the 2026 tariff schedule as the current MDC catalogue, but confirm any new XML acceptance rule with NHIA/CLAIM-it before production submission.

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
