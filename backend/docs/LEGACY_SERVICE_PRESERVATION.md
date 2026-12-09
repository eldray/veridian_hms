# Legacy service preservation audit

## Purpose

Produce a complete, read-only audit of legacy service definitions that have at least one historical `Attendance_Service` transaction. The report compares each used legacy service with the current `legacy_service_mappings` decision and the target catalogue entry.

## Run

From the `backend` directory:

```bash
npx tsx src/scripts/auditLegacyServices.ts
```

The report is written to `backend/tmp/legacy-service-audit.json` (the `tmp/` directory is ignored by Git). An optional output path can be supplied:

```bash
npx tsx src/scripts/auditLegacyServices.ts tmp/legacy-service-audit.json
```

## Report contents

- Legacy service ID, code, description and category references.
- Historical transaction count derived from staged `Attendance_Service.Service_ID`.
- Top-up flag where present in the source service definition.
- Existing mapping status, target ID, target code/name and target-active check.
- Duplicate legacy code groups.
- Summary counts by mapping status.

## Safety

- Reads only `legacy_import_records`, `legacy_service_mappings` and `ServiceCatalog`.
- Does not connect to SQL Server.
- Does not write to operational patient, attendance, billing, pharmacy, laboratory or catalogue tables.
- Does not create or update mapping decisions.
- Does not migrate historical transactions.

The audit report is local output and must not be committed if it contains any source-system data. It contains service metadata and counts only, but remains excluded by the backend `tmp/` ignore rule.
