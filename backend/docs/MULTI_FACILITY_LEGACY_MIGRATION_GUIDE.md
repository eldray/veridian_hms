# Multi-facility legacy migration guide (HospitalBooks / SQL Server → Veridian HMS)

## 1. Purpose and operating principle

This guide describes how to assess and migrate another facility that uses the same legacy HospitalBooks system into an existing Veridian HMS installation.

**The migration software should be reusable; the source data must be assessed separately for every facility.** A shared application version does not guarantee identical database schemas, reference data, code meanings, configuration, customisations, data quality or operating practices.

The process is deliberately divided into:

1. Source connection and facility identification.
2. Read-only schema discovery.
3. Read-only data profiling and code inventory.
4. Full raw archival into Veridian's isolated legacy archive.
5. Source-to-Veridian mapping and duplicate resolution.
6. Dry-run planning and review.
7. Controlled operational import (only after the importer is implemented and approved).
8. Reconciliation, sign-off and retention.

The raw archive is evidence and a recovery/reference layer. **Archiving is not the same as migrating records into operational HMS tables.** Never treat a successful archive run as proof that patients, encounters, prescriptions, stock, bills or claims have been operationally imported.

## 2. Will the existing migration code work for another facility?

### What is normally reusable

If the other facility uses a compatible version of the same HospitalBooks SQL Server application, these components should be reusable after compatibility checks:

- SQL Server connection and metadata discovery.
- Table/column/type/primary-key/foreign-key inventory.
- Generic raw table archiving.
- Chunked extraction and resumable table processing.
- Source payload hashing and archive storage.
- Generic profiling and reconciliation framework.
- The migration workflow, checklists and reporting structure.

### What must be checked for each facility

Do not assume these are identical:

- HospitalBooks version, database build, schema and custom SQL objects.
- Table names, column names, data types, nullability and keys.
- Facility-specific lookup/reference tables and code values.
- Patient folder/card numbering rules and duplicate patient records.
- Attendance, payment mode, billing module, outcome and status codes.
- Diagnosis identifiers and code systems.
- Service, tariff, product, medicine, package, supplier and warehouse codes.
- NHIS configuration, facility identifiers, claim conventions and historical claim statuses.
- Ward, bed, department, staff and user identifiers.
- Time zone, date formats, currency, rounding and historical business rules.
- Local customisations, deleted/inactive catalogue rows and data-quality anomalies.

A source code is not automatically a Veridian code. Even when two facilities use the same code string, confirm that the code has the same meaning, unit, category, effective period and workflow. Do not map by description similarity or matching price alone.

### Reusable code versus facility-specific data

| Item | Reuse? | Required treatment |
|---|---|---|
| Generic SQL Server discovery | Usually | Run against each facility and compare schema fingerprints |
| Generic raw archive | Usually | Give every facility and snapshot a unique run key |
| Source table names | Not guaranteed | Discover; never hard-code assumptions without validation |
| Source integer IDs | No | Preserve as source identifiers; do not use as Veridian primary keys |
| Diagnosis/service/drug codes | Only after validation | Build and approve a facility-specific crosswalk |
| Tariffs/prices | No | Preserve historical values and effective dates; do not replace with current tariffs |
| Patient/card/attendance IDs | No | Preserve source IDs in a source-scoped crosswalk |
| Staff/user IDs | No | Map to approved users or a dedicated migration operator with provenance |
| Operational import rules | Shared framework, facility-specific mappings | Profile and dry-run each facility independently |

## 3. Safety rules (mandatory)

1. Obtain written authorisation from the facility that owns the source data and confirm the permitted purpose, scope, retention period and responsible data controller.
2. Use a read-only SQL Server account for discovery, profiling and extraction wherever possible. Do not update, delete, rename, truncate or otherwise alter the source database.
3. Keep database credentials in local environment variables or an approved secret manager. Never commit passwords, connection strings, patient exports or raw discovery reports.
4. Confirm the destination Veridian facility/tenant model and data ownership before import. If the current Veridian database is a single-facility database, do not mix another facility's operational data into it without an explicit multi-facility/tenant design and approval.
5. Take and verify a source backup and a destination PostgreSQL backup before any production import. Do not run destructive reset/clean commands.
6. Run discovery, profiling, mapping and test imports against a disposable target database first.
7. Preserve the raw archive. Do not rewrite it to make operational imports easier.
8. Never infer a diagnosis from a medicine, investigation, symptom or procedure. Keep uncertain clinical records for clinician review.
9. Do not reconstruct a financial allocation, payment, stock balance or claim status unless the source evidence supports it.
10. Do not use current tariffs or current medicine/service catalogue values to rewrite historical transactions.
11. Use explicit approval gates. A successful script exit is not a substitute for clinical, financial and data-owner sign-off.
12. Restrict access to reports containing schema details or any patient-level information. Prefer aggregate reports and masked previews.

## 4. Prepare a new facility source connection

### 4.1 Record facility and source details

Create a migration worksheet outside Git containing:

- Facility name and an internal facility slug (for example `facility-north`).
- Source system name and version/build.
- SQL Server host/instance and database name.
- Source schema(s) to include.
- Source timezone and currency.
- Extraction date and snapshot label.
- Data owner and migration approver.
- Read-only account confirmation.
- Known customisations or downtime constraints.

Do not put passwords or patient data in this worksheet if it will be shared.

### 4.2 Configure the backend environment

From the repository's `backend` directory, configure the existing source connection variables in the local `.env` file. Use the facility's own values:

```dotenv
LEGACY_SQLSERVER_SERVER=SOURCE_SQL_SERVER
LEGACY_SQLSERVER_PORT=1433
LEGACY_SQLSERVER_DATABASE=FACILITY_DATABASE
LEGACY_SQLSERVER_USER=READ_ONLY_USERNAME
LEGACY_SQLSERVER_PASSWORD=LOCAL_SECRET
LEGACY_SQLSERVER_ENCRYPT=false
LEGACY_SQLSERVER_TRUST_CERT=true

# Optional: limit discovery/archive to one SQL Server schema.
# Omit this if the whole database is in scope.
# LEGACY_SQLSERVER_SCHEMA=dbo

# Destination is the Veridian PostgreSQL database.
DATABASE_URL=YOUR_EXISTING_VERIDIAN_POSTGRES_CONNECTION
```

Use the actual server, instance, port, database and security requirements supplied by the facility's DBA. Do not copy the previous facility's credentials. Do not commit `.env`.

The archive script's run identity uses source system, source database and run key. Therefore make the run key unique across facilities, even if two facilities use the same database name. Include a facility slug and snapshot date, for example:

`facility-north-hospitalbooks-2027-01-15`

Do not reuse the Fuo/HospitalBooks run key for another facility.

## 5. Step 1 — Read-only schema discovery

From `backend`:

```bash
npm install
npm run legacy:discover
```

This command is intended to inventory SQL Server user tables, columns, data types, nullability, identity columns, primary keys, foreign keys and row counts. It does not import operational records.

For exact row counts, the discovery guide documents:

```bash
npx tsx src/scripts/discoverLegacySqlServer.ts --exact-counts
```

Exact counts may scan large tables and take considerably longer. Use the default metadata inventory first; request exact counts when planning and source capacity allow.

Expected local output is written under `backend/tmp/`:

- `legacy-database-discovery-*.json`
- `legacy-database-discovery-*.md`

Keep these reports private. Compare the new facility's inventory with the existing HospitalBooks inventory. Record differences in:

- Tables added or missing.
- Columns added, removed or renamed.
- Data type/nullability changes.
- Primary-key and foreign-key changes.
- Tables without primary keys.
- Large row-count differences.
- New or altered lookup tables.

**Stop and investigate** if a required table or key differs from the assumptions used by an importer. Do not force a migration by renaming source tables or editing the source database.

## 6. Step 2 — Profile actual data and code values

Schema discovery tells us what structures exist; it does not tell us whether their data has the same meaning.

Run the read-only profiling commands that exist in the current backend:

```bash
npm run legacy:profile
npm run legacy:logical-profile
npm run legacy:identity-payment-profile
```

Check the current `backend/package.json` before relying on a command, because scripts may evolve. The existing profilers are aggregate/read-only tools; they are not full operational importers.

For each facility, produce a data profile that covers:

- Exact source counts for candidate tables.
- Null and duplicate primary/composite keys.
- Declared foreign-key orphans.
- Inferred patient/card/attendance link candidates and orphan counts.
- Date ranges, invalid dates and future dates.
- Unknown status, attendance type, payment mode and outcome values.
- Distinct diagnosis codes and their descriptions/code system.
- Distinct service codes, categories, tariff types and effective dates.
- Distinct medicine/product/package codes, units and pack sizes.
- Stock warehouses, batches and movement types.
- Payer, NHIS, claim and payment status values.
- Empty tables and tables without reliable row identity.

Prefer aggregate SQL. Do not print names, phone numbers, Ghana Card/NHIS numbers, clinical notes, prescriptions, addresses or payment references into routine reports. If a bounded row preview is required, mask identifiers and free text by default and document why the preview is needed.

### 6.1 Build a source code inventory

For every code family, export a controlled inventory with at least:

- Source schema and table.
- Source code/ID.
- Source description/label.
- Source category/type.
- Unit, route, strength or package where applicable.
- Active/inactive flag.
- Effective start/end date, if available.
- Facility-specific usage count.
- Proposed Veridian target and mapping status.
- Evidence and reviewer.

At minimum, assess diagnosis, service, medicine/product, package, tariff, payment mode, attendance type/status/outcome, department, ward, bed, warehouse and NHIS-related codes.

## 7. Step 3 — Archive the entire source database

The raw archive is separate from operational migration. It stores source table rows as JSON payloads in the legacy archive tables and does not create live patients, attendances, bills or stock records.

First run a preview:

```bash
npm run legacy:archive -- --run-key=facility-north-hospitalbooks-2027-01-15
```

Review the facility/database identity, table count and estimated source rows. Confirm that the destination `DATABASE_URL` points to the intended Veridian database.

Only after approval and verified backups, execute:

```bash
npm run legacy:archive -- --execute --run-key=facility-north-hospitalbooks-2027-01-15
```

Use a new unique run key for every facility snapshot. If resuming the same unchanged snapshot after a failure, use the same run key so completed tables can be skipped and incomplete tables retried according to the script's behavior. Do not reuse a run key for a different snapshot.

### 7.1 Verify the archive

In PostgreSQL `psql` or pgAdmin Query Tool, substitute the exact run key:

```sql
SELECT
    r."runKey",
    r."sourceServer",
    r."sourceDatabase",
    r."status" AS run_status,
    COUNT(t."id") AS total_tables,
    COUNT(*) FILTER (WHERE t."status" = 'completed') AS completed_tables,
    COUNT(*) FILTER (WHERE t."status" = 'failed') AS failed_tables,
    COUNT(*) FILTER (WHERE t."status" <> 'completed') AS incomplete_tables,
    SUM(t."archivedCount") AS archived_rows
FROM "legacy_archive_runs" r
LEFT JOIN "legacy_archive_tables" t ON t."runId" = r."id"
WHERE r."runKey" = 'facility-north-hospitalbooks-2027-01-15'
GROUP BY r."id";
```

Then verify physical row storage per table:

```sql
WITH table_storage AS (
    SELECT
        t."id",
        t."status",
        t."expectedCount",
        t."archivedCount",
        COUNT(a."id") AS actual_stored_rows
    FROM "legacy_archive_tables" t
    LEFT JOIN "legacy_archive_rows" a ON a."tableId" = t."id"
    JOIN "legacy_archive_runs" r ON r."id" = t."runId"
    WHERE r."runKey" = 'facility-north-hospitalbooks-2027-01-15'
    GROUP BY t."id", t."status", t."expectedCount", t."archivedCount"
)
SELECT
    COUNT(*) AS total_tables,
    SUM("expectedCount") AS expected_source_rows,
    SUM("archivedCount") AS recorded_archived_rows,
    SUM(actual_stored_rows) AS actual_stored_rows,
    COUNT(*) FILTER (WHERE "status" <> 'completed') AS incomplete_tables,
    COUNT(*) FILTER (
        WHERE "expectedCount" IS NOT NULL
          AND "expectedCount" <> "archivedCount"
    ) AS source_count_mismatches,
    COUNT(*) FILTER (
        WHERE "archivedCount" <> actual_stored_rows
    ) AS storage_count_mismatches
FROM table_storage;
```

Interpret the results carefully:

- A completed run and all completed table statuses indicate the archive script completed its per-table checks.
- `archivedCount = actual_stored_rows` confirms the archive metadata agrees with the physical number of stored rows.
- `expectedCount <> archivedCount` requires investigation. Do not automatically call it harmless metadata drift or data loss. Check the exact archive script version, how `expectedCount` was populated, the source counts at extraction time and any source changes during extraction.
- If there are storage mismatches, incomplete tables or a failed run, stop and investigate before operational mapping.

Do not re-run a completed archive with a new key merely to make counts match. Preserve the original run and its reports.

## 8. Step 4 — Decide whether codes can be reused

Create a facility-specific crosswalk for every code family. Each row should have:

| Field | Meaning |
|---|---|
| `sourceFacility` | Stable facility slug |
| `sourceSystem` | Legacy application name/version |
| `sourceSchema` / `sourceTable` | Exact source location |
| `sourceCode` | Original code/ID as text |
| `sourceLabel` | Original label |
| `targetEntity` | Veridian model/catalogue |
| `targetId` / `targetCode` | Existing approved Veridian reference |
| `mappingStatus` | unmapped / proposed / approved / rejected |
| `mappingEvidence` | Reason and evidence |
| `reviewedBy` / `reviewedAt` | Human reviewer and date |

### 8.1 Mapping rules

- Preserve source IDs as strings in source-scoped provenance. Never assume a legacy integer is a Veridian CUID or UUID.
- Reuse an existing Veridian catalogue item only after confirming semantic equivalence.
- Do not create a new operational medicine, diagnosis or service just because a source code is missing.
- Do not map by description similarity, spelling similarity, code prefix or price alone.
- For medicines, compare active ingredient, strength, dosage form, route, unit, pack size and brand/generic semantics.
- For services, compare clinical meaning, service category, billing module, procedure/result behavior, payer and effective period.
- For diagnoses, compare the actual coding system and version, code, description and any required specificity. Do not infer diagnoses from treatment.
- For tariffs, preserve original amounts, payer, billing module, branch, effective dates and currency. Historical transaction values must not be recalculated using today's tariffs.
- Unknown or ambiguous codes remain unmapped and are quarantined for review.

### 8.2 Same code string does not guarantee same meaning

For example, source code `1001` at Facility A and source code `1001` at Facility B may refer to different services or medicines. Crosswalk uniqueness must therefore include the facility/source identity, not just the code.

Conversely, two different source codes may represent the same approved Veridian item. They can map to the same target only after documented review.

## 9. Step 5 — Patient identity and duplicate resolution

Do not copy source patient IDs directly into Veridian primary keys.

Use a stable source identity such as:

`sourceSystem + sourceFacility + sourceDatabase + sourceSchema + sourceTable + sourcePrimaryKey`

Maintain a crosswalk from that source identity to the Veridian patient ID.

Patient matching must use approved identifiers and explicit rules. Consider:

- Existing Veridian folder number and legacy folder number.
- NHIS number and Ghana Card reference, where legally authorised and available.
- Verified date of birth and other approved demographic identifiers.
- Existing facility-specific card history.
- Duplicate and conflicting identifiers.

Never merge patients solely because their names or phone numbers look similar. Do not invent missing dates of birth, sex, folder numbers or identifiers. Quarantine ambiguous matches for authorised manual review.

If the same patient attended two facilities, the migration owner must decide whether the person is one shared Veridian patient with multiple facility histories or separate facility-scoped records under the approved tenant model.

## 10. Step 6 — Map relationships and import dependencies

The import order must follow verified parent-child relationships, not alphabetical table order.

A typical sequence is:

1. Approved reference/catalogue mappings.
2. Patient identity and patient crosswalk.
3. Patient cards and supplemental demographics.
4. Attendance/visit headers and attendance crosswalk.
5. Diagnoses, symptoms, vitals, clinical notes and examinations.
6. Service requests, investigations, results and procedures.
7. Medication requests, dispensing and administration events.
8. Wards, beds, admission and discharge episodes.
9. Maternal, delivery, postnatal, immunisation and family-planning records.
10. Product, supplier, purchase, stock ledger and batch history.
11. Bills, charges, payments, refunds, cash postings and NHIS claim history.
12. Ancillary tables with a documented mapping decision.

This is a planning order, not permission to import. Confirm each source table's actual meaning and target relation first.

### 10.1 Preserve clinical meaning

- Keep multiple dated diagnoses and notes; do not overwrite history with one summary field.
- A medicine request is not proof that it was dispensed.
- A dispensed medicine is not proof that it was administered.
- A laboratory request is not a completed result.
- An attendance marked IPD is not by itself proof of a completed admission episode.
- Preserve author and event timestamp where available.
- Preserve original text and units when no safe structured equivalent exists.
- Do not auto-add a diagnosis based on a medicine, test, symptom or common indication.

### 10.2 Preserve financial meaning

- Distinguish supplier invoices from patient bills.
- Preserve charges, receipts, payment allocations, reversals, refunds and voids as separate events.
- Do not import a patient balance snapshot as an additional payment or charge if the transaction ledger already represents it.
- Do not invent payment-to-invoice allocations where the source does not record them.
- Reconcile by date, payer, attendance, receipt/reference and transaction type.
- Keep historical NHIS claims in historical status; do not resubmit old claims as new claims.

### 10.3 Preserve inventory meaning

- Treat inventory rows as a movement ledger until proven otherwise.
- Identify opening balances, receipts, issues, returns, adjustments, transfers, expiry and batch movements.
- Resolve product, package, warehouse, department and batch mappings first.
- Do not import both a current balance snapshot and all historical movements as additive stock.
- Reconcile quantity by item, warehouse, batch and movement date before enabling operational stock.

## 11. Step 7 — Dry-run plan and review

Before operational import, generate a plan that reports, per source table:

- Source row count.
- Eligible rows.
- Already-matched rows.
- New records proposed.
- Duplicate candidates.
- Orphaned relationships.
- Unmapped codes.
- Invalid or missing required fields.
- Quarantined/rejected rows and reason.
- Target model and dependency order.

The plan must be read-only. It must not create operational records or alter balances.

The current repository contains discovery, profiling, logical profiling, identity/payment profiling, raw archiving and service-specific staging commands. The complete generic operational `legacy:plan`, `legacy:preview`, `legacy:import` and `legacy:verify` workflow must not be assumed to exist unless it is implemented and tested in the current branch. The service-specific `migrate:legacy` command is not a full patient/clinical/financial importer.

## 12. Step 8 — Test import into a disposable Veridian database

Before production:

1. Create a separate disposable PostgreSQL database using the same schema/migrations as the intended Veridian release.
2. Apply schema migrations and generate the Prisma client.
3. Seed only the required core/reference records; do not seed demo patients into the test data set.
4. Run the approved crosswalk and dry-run.
5. Import a small, representative, approved subset.
6. Test restart/resume behavior and duplicate execution.
7. Test a deliberately unmapped code, orphan child row and duplicate patient candidate; each must be reported safely.
8. Verify foreign keys, unique constraints, event dates, source identifiers and hashes.
9. Reconcile source, staged, imported, skipped and rejected counts.
10. Reconcile patient/attendance relationships, clinical history, stock quantities and financial totals.
11. Obtain clinical, pharmacy, finance, data-owner and technical sign-off as appropriate.

The importer must be idempotent: rerunning the same snapshot must not create duplicate operational records. A changed source payload for an existing source key must be surfaced as a conflict, not silently overwritten.

## 13. Step 9 — Production import approval and execution

Production import is permitted only when all of the following are true:

- Facility authorisation and data-processing scope are documented.
- Source schema and code inventories are reviewed.
- Patient duplicate and identity decisions are approved.
- All required code mappings are approved or explicitly quarantined.
- Parent-child relationships and orphan policies are documented.
- The disposable test import passed.
- Source and destination backups are completed and restore-verified.
- A maintenance/downtime and cutover plan is agreed.
- Import batches are checkpointed, resumable and idempotent.
- Rollback/recovery and post-import reconciliation owners are named.
- Clinical and financial owners approve the migration scope.

Run the import with an explicit facility identifier and snapshot ID. Log every batch, source key, target key, outcome and rejection reason. Do not use a generic `--force` option to bypass validation.

Do not delete, truncate or modify the source database after import. Keep it available under the agreed retention and access policy.

## 14. Step 10 — Reconciliation and sign-off

The final report must reconcile, by facility and snapshot:

| Domain | Required reconciliation |
|---|---|
| Patients | Source, matched, newly created, duplicate, quarantined |
| Cards/identifiers | Source count, unique count, conflicts, linked patients |
| Attendances | Source count, imported, skipped, duplicate, orphaned patient links |
| Diagnoses/notes/vitals | Source and imported counts by type/date; preserved authorship |
| Lab/scan/procedures | Requests and results separately; linked attendance counts |
| Medicines | Requested, dispensed and administered events separately |
| Inventory | Opening + receipts - issues/returns/adjustments = closing quantity by item/location/batch |
| Billing | Charges, receipts, allocations, refunds, reversals and balances |
| NHIS | Claims and claim lines by historical status; no unintended resubmissions |
| Maternal/specialty | Parent patient/attendance links and record counts |
| Provenance | Every imported record traces to source facility, table and source key |

All differences must have an explanation, an owner and an approval. Do not sign off based only on total row counts; verify relationships and monetary/quantity totals.

## 15. Suggested facility migration folder

Keep facility-specific working material outside the public repository and restrict access:

```text
migration-work/
  facility-north/
    authorisation/
    connection-notes/          # no committed secrets
    discovery/
    profiling/
    code-inventories/
    mapping-crosswalks/
    archive-verification/
    dry-run/
    test-import/
    reconciliation/
    approvals/
```

Do not commit raw exports, credentials, patient-level reports or source database backups to Git.

## 16. Operator checklist

### Before connecting
- [ ] Facility data-owner approval obtained.
- [ ] Facility slug and unique snapshot ID assigned.
- [ ] Source version/build and database identified.
- [ ] Read-only SQL Server account tested.
- [ ] Destination database confirmed.
- [ ] Credentials stored locally, not in Git.

### Discovery and profiling
- [ ] `npm run legacy:discover` completed.
- [ ] Schema differences reviewed.
- [ ] `npm run legacy:profile` completed where supported.
- [ ] `npm run legacy:logical-profile` completed where supported.
- [ ] `npm run legacy:identity-payment-profile` completed where supported.
- [ ] Code inventories exported and reviewed.
- [ ] Duplicate, orphan and date anomalies documented.

### Archive
- [ ] Archive preview reviewed.
- [ ] Source and destination backups verified.
- [ ] Archive executed with a unique facility/snapshot run key.
- [ ] Run status is completed.
- [ ] All table statuses are completed.
- [ ] Actual stored row counts reconcile with recorded archived counts.
- [ ] Expected/source count discrepancies investigated, not dismissed.
- [ ] Raw archive retained unchanged.

### Operational migration
- [ ] Source-to-target crosswalk approved.
- [ ] Patient matching/duplicate decisions approved.
- [ ] Dependency and rejection policies approved.
- [ ] Dry-run report reviewed.
- [ ] Disposable database test passed.
- [ ] Clinical, pharmacy, finance and technical sign-offs obtained.
- [ ] Production backups and recovery plan verified.
- [ ] Import batches and idempotency verified.
- [ ] Final reconciliation and sign-off completed.

## 17. Current implementation status and important limitations

This guide documents the safe repeatable process; it does not claim that every stage is already automated.

Currently available in the backend package scripts are:

- `legacy:discover`
- `legacy:profile`
- `legacy:logical-profile`
- `legacy:identity-payment-profile`
- `legacy:archive`
- Service-specific `migrate:legacy*`, audit and mapping commands.

The raw archive stores the source data separately from operational HMS tables. The existing service migration is limited to service-related staging and is not a full historical patient/clinical/billing importer.

A complete multi-facility operational importer still requires facility-scoped provenance/crosswalks, generic mapping plans, dry-run previews, reviewed operational import handlers and full reconciliation. Do not represent those planned capabilities as implemented until code, tests and documentation confirm them.

**Bottom line:** Reuse the migration engine only after checking compatibility. Discover and profile every facility's SQL data first, preserve its raw archive, review its code crosswalks, then test and approve a separate operational import. This protects Veridian's existing patient records, clinical history, stock and financial data.
