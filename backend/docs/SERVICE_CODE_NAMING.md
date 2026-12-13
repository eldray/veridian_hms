# Scan and Procedure Service Code Standard

## Facility-facing catalogue code

- Procedure service catalogue codes use the existing `ProcedureTemplate.procedureCode` unchanged (for example, `ASUR01A` or `OBGY01A`).
- Scan service catalogue codes use the existing `ScanTemplate.scanCode` unchanged (for example, `scan01x`).
- Do not add `PROC-` or `SCAN-` to the facility-facing `ServiceCatalog.code`.
- The service name remains the primary human-readable label; the short code is shown alongside it.

## Separate NHIS identifiers

- Procedure NHIS tariff identifiers remain in `ServiceCatalog.nhisServiceCode` and `ProcedureTemplate.procedureCode`.
- Scan NHIS investigation identifiers remain in `ServiceCatalog.nhisServiceCode` and `ScanTemplate.investigationCode`.
- Removing a display/catalogue prefix must never alter NHIS tariff or investigation identifiers, G-DRG links, prices, or claims payloads.

## Reseeding and existing records

- Core seeding creates new scan/procedure catalogue rows with the short template code.
- When reseeding an existing database, it finds the catalogue row by its template relation (or its prior prefixed code) and updates that same row in place.
- Existing catalogue IDs are preserved so attendance, billing, pricing, and other foreign-key references remain attached.
- If a clean code is already owned by a different catalogue row, seeding reports a conflict rather than overwriting or merging records.

## Scope

This standard changes scan/procedure service catalogue codes only. It does not rename historical source codes, legacy mapping keys, NHIS codes, G-DRG codes, or unrelated service types.

## Procedure services billed under NHIS investigation tariffs

Some clinical procedures appear in the NHIS Investigation tariff list with an `INVE` code. Keep the identifiers separate:

- `ProcedureTemplate.procedureCode` is the facility procedure workflow code and is linked to the appropriate G-DRG mapping.
- Where a procedure is billed under an NHIS Investigation tariff, the identifier is stored only on its linked `ServiceCatalog.nhisServiceCode`; it is not a `ProcedureTemplate` field.
- `ServiceCatalog.nhisServiceCode` receives the official NHIS identifier; it must not replace the procedure's G-DRG mapping.
- Procedure pricing uses the official NHIS investigation tariff when a separate ServiceCatalog mapping supplies it; the procedure's `procedureCode` and G-DRG link remain the clinical procedure identifiers.
