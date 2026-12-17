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

## Administrator-approved December 2026 service decisions

The reviewed mapping manifest now also records the administrator-approved decisions for HospitalBooks services 1536, 1475, 1479, 1484, 920, 5439, 5747, 5715, 1494 and 1474. Run the core seed first so all target catalogue entries exist, then use the reviewed mapping apply command in dry-run mode before applying.

- Hepatitis B (1536) maps to HBsAg (INVE63D).
- Minor surgery/procedure and suturing legacy services (1475, 1479 and 1484) map to Dressing And Minor Suturing. Their manifest entries include machine-readable age routing in the mapping notes: under 12 years to ZOOM07C; age 12 years and above to ZOOM07A. The mapping registry's primary target remains ZOOM07A for compatibility with its single-target foreign key. Any future transaction importer must read the `AGE_ROUTING_JSON=` note and select the target using age at the service date; the registry alone does not perform this routing.
- Vaginal Speculum (920) and Absorbent Plaster (5439) are non-medication consumable stock items. They are seeded with zero opening quantity and zero prices so the facility must configure stock and pricing.
- Anaesthesia Assessment (5747) is a procedure template for documentation within the associated procedure. Its catalogue entry is zero-priced, has no NHIS code and carries `includedInAssociatedProcedure` / `noSeparateCharge` metadata to avoid a separate charge.
- Maternal Health Record Book (5715), Medical Report (1494) and Medication Top-up (1474) map to separate miscellaneous service catalogue entries. Facility pricing remains configurable.

These are catalogue and mapping decisions only. They do not rewrite archived templates, historical result rows, source HospitalBooks data or operational patient/attendance/billing records. The age-based rule is persisted as mapping metadata for a future importer; it must not be described as already active in a historical transaction importer until that importer explicitly implements and tests the rule.

