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

## Reviewed mapping decisions

`src/scripts/legacyServiceMappingDecisions.json` is the reviewed mapping manifest. The apply script validates the exact target ID, code, name, active flag, service category and service type before saving. It supports laboratory tests and procedures (and other explicitly declared target categories/types). A dry run is the default; `--apply` is required to save decisions.

The current manifest contains 57 decisions: the two previously reviewed decisions (legacy services 740 and 607), plus 55 additional evidence-reviewed lab/procedure/scan decisions. The latest five additions are supported by matching legacy descriptions and result templates, including child dressing, two-region MRI, two-region X-ray, total cholesterol and bilateral tubal ligation. This is not a claim that all historically used services are mapped. Ambiguous services remain for review.

## Top-up relationship preservation

`src/scripts/legacyServiceTopUpRelationships.json` preserves the 12 distinct base-service to top-up-service relationships extracted from the staged `AccreditorServiceTopUps` table (19 source rows; duplicate matches were normalized). These are historical billing relationships, not instructions to dispense medicines or to merge a top-up into its base service. Keep each top-up as a separate billing reference when designing historical billing migration. Where a related service code is null in this evidence manifest, resolve it from staged `Service_List` before any transaction migration.

## Safety

- Reads only `legacy_import_records`, `legacy_service_mappings` and `ServiceCatalog`.
- Does not connect to SQL Server.
- Does not write to operational patient, attendance, billing, pharmacy, laboratory or catalogue tables.
- Does not create or update mapping decisions during audit.
- Does not migrate historical transactions.

The audit report is local output and must not be committed if it contains any source-system data. It contains service metadata and counts only, but remains excluded by the backend `tmp/` ignore rule.
