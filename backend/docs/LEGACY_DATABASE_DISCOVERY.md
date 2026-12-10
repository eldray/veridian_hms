# Full legacy database discovery and migration plan

## Purpose

The legacy service catalogue and service transactions have already been preserved in the staging tables. This discovery command inventories the **entire** SQL Server database so the remaining historical migration can be designed against the actual source schema rather than guessed table names.

## Run discovery

From the `backend` directory, ensure the existing `LEGACY_SQLSERVER_*` connection variables and `DATABASE_URL` are configured, then run:

```bash
npm run legacy:discover
```

The command is read-only. It inventories all user tables (or the schema named by `LEGACY_SQLSERVER_SCHEMA`), columns, SQL data types, nullability, identity columns, primary keys, foreign keys and row counts. It does not select patient names, clinical values, payment details or other source row contents. It does not write to SQL Server or PostgreSQL.

By default, row counts come from SQL Server partition metadata and are suitable for initial inventory. To request exact counts (which scans each table and can take longer), run:

```bash
npx tsx src/scripts/discoverLegacySqlServer.ts --exact-counts
```

## Output

Two local reports are written under `backend/tmp/`:

- `legacy-database-discovery-*.json` — complete machine-readable schema inventory.
- `legacy-database-discovery-*.md` — readable table-by-table report.

The reports are local and must not be committed or shared publicly because table and column names can reveal internal system design.

## What happens after discovery

1. Review the inventory and identify source tables for patients, attendances, clinical history, admissions, pharmacy, laboratory, scans, procedures, bills, payments and claims.
2. Inspect representative data only for the identified tables, using a separate read-only profiling/preview command with sensitive values masked.
3. Map source fields and relationships to the current Prisma models. Define explicit decisions for duplicate patients, missing identifiers, invalid dates, orphan records, financial balances and historical codes.
4. Build a dry-run importer with a source-to-target crosswalk, stable legacy identifiers, checkpoints, idempotency and a detailed rejection report.
5. Test against a disposable PostgreSQL database, reconcile counts and financial totals, and review clinical links before any production import.
6. Run the production import only after backup, approval and a verified rollback/recovery plan.

## Important boundary

The existing `migrate:legacy` command imports only the 16 service-related source tables into legacy staging. It does **not** migrate historical patients, attendances, diagnoses, prescriptions, results, admissions, bills, payments or claims into operational HMS tables.

The discovery command does not perform those imports. Their source schema, business rules and target mappings must first be established from the generated inventory and controlled profiling. Do not run an unreviewed bulk import into operational tables.
