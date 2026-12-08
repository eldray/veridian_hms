# Legacy service migration (SQL Server → PostgreSQL)

## Scope and safety

This migration adds an archival staging layer. It does **not** replace or mutate
`ServiceCatalog`, `ServicePricing`, billing, laboratory, procedure, attendance,
or claims workflows. No clinical or financial records are activated in the
operational HMS by this staging migration.

The staging tables are:

- `legacy_import_batches`: one repeatable import batch per source table and batch key.
- `legacy_import_records`: immutable source-row payloads with a stable source key and hash.
- `legacy_service_mappings`: reviewed mapping from a source `Service_ID` to an
  existing Veridian `ServiceCatalog.id`.

## Preservation rules

1. Keep the SQL Server primary key as text in `sourcePrimaryKey`; never replace it
   with a PostgreSQL-generated ID.
2. Serialize each source column to a JSON string, retaining explicit JSON nulls.
   This prevents loss of precision for `decimal`, `numeric`, `bigint`, dates,
   times and GUIDs. Do not convert monetary values to JavaScript floating point.
3. Store the exact source schema, table and database identifiers.
4. Calculate SHA-256 over a deterministic, key-sorted serialization of the
   payload. Re-importing an identical source row must be idempotent; a changed
   payload for the same source key must be reported as a conflict, not silently
   overwritten.
5. Preserve empty tables as zero-row source evidence in the migration register;
   do not manufacture records for them.
6. Do not infer service equivalence from description, code similarity, or matching
   tariff amounts. Mapping status remains `unmapped` until explicitly reviewed.
7. Keep current and historical exemption tables separate. Keep the top-up
   relationship table separate from `Service_List.TopUpServiceID`.
8. Do not import legacy attendance rows into live `ServiceRendered` until
   attendance, staff, branch, payer, settlement and clinical-result mappings
   have been independently validated.

## Known source groups and audited counts

| Source | Audited count | Notes |
|---|---:|---|
| `Service_List` | 2,523 | Legacy integer service IDs |
| `Service_Category` | 15 | Preserve category IDs as supplied |
| `service_result_types` | 2 | Reference data |
| `service_result_templates` | 2,663 | Service-linked result definitions |
| `Attendance_Service` | 61,736 | Billing and result metadata; inspect ordinal gaps |
| `attendance_service_results` | 221,462 | Depends on attendance-service rows |
| `attendance_service_requests` | 2 | Attendance/service references |
| `Service_Tariff_Batch` | 1 | Parent of tariff rows |
| `Service_Tariff` | 9,235 | Historical prices and effective dates |
| `accreditor_service_exempts` | 1,798 | Current exemptions |
| `accreditor_service_exempts_status` | 3 | Status lookup |
| `Accreditor_Service_Exempts_old` | 103 | Historical exemptions; keep separate |
| `AccreditorServiceTopUps` | 19 | Separate service-to-top-up links |
| `ANCServiceTable` | 24 | 24 valid service references; 11 zero rates |
| `nhis_opd_claims_options` | 9 | Adult/child service pairs and attendance types |
| `patient_startup_services` | 11 | Service, module and attendance-type startup rules |
| `wards.RateServiceID` | 14 wards | 13 populated references; 3 distinct services |

The following were confirmed empty: `Attendance_Service_Result`,
`Attendance_Accreditor_Service_Exempts`, `AccreditorProductTopUps`, and
`ServiceAcceptedExemptTable`.

Counts above are audit observations, not hard-coded import limits. Recount at
extraction time and store the actual count in each batch.

## Dependency-aware extraction order

1. `Service_Category`, `service_result_types`, `Service_List`
2. `service_result_templates`
3. `Service_Tariff_Batch`, then `Service_Tariff`
4. `accreditor_service_exempts_status`, current exemptions, historical exemptions
5. `AccreditorServiceTopUps`, `ANCServiceTable`, `nhis_opd_claims_options`,
   `patient_startup_services`
6. `Attendance_Service`, then `attendance_service_results`
7. `attendance_service_requests` (after attendance and service references)
8. Ward rate references (preserve as part of the ward migration, not as a new ward)

## Import protocol

For each source table:

1. Create a batch with a deterministic `batchKey` (for example a snapshot ID).
2. Extract in primary-key order and bounded batches; do not build a single huge
   JSON array for the 61k/221k tables.
3. Stage rows in transactions using the unique source key.
4. Verify extracted count, staged count, distinct source keys and hash conflicts.
5. Mark the batch imported only after reconciliation passes.
6. Keep failed batches and error details for resumable processing.

## Before operational mapping

The source `Service_List.Service_ID` is an integer while Veridian's
`ServiceCatalog.id` is a CUID string. The mapping table deliberately keeps the
target ID nullable. Mapping requires human-reviewed evidence and must not create
new operational services automatically.

Likewise, legacy tariff rows contain billing-module, tariff-code, branch,
effective-date and audit fields that are not equivalent to a single current
cash/NHIS/insurance/corporate price. Preserve the raw tariff history first.
Only create operational `ServicePricing` rows after the business meaning of
each tariff code and payer is confirmed.

## Validation checklist

- [ ] Confirm Prisma schema validation and generated client.
- [ ] Apply the staging migration to a disposable PostgreSQL database first.
- [ ] Verify all three tables and indexes exist.
- [ ] Test duplicate import of the same source snapshot (no duplicate rows).
- [ ] Test changed payload for an existing source key (must surface conflict).
- [ ] Reconcile row counts and SHA-256 hashes by source table.
- [ ] Verify all staged child rows reference an existing batch.
- [ ] Keep operational service mappings at `unmapped` until reviewed.
- [ ] Obtain backup and approval before production application.

## Current implementation boundary

This branch contains the Prisma staging models and the corresponding PostgreSQL
migration SQL. It does not yet contain a production SQL Server extractor, a bulk
loader, or operational mapping logic. Those are separate deliverables and must
be tested against a real source snapshot and a disposable target database before
any production import.
