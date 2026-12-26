# Migration runbook: HospitalBooks to Veridian

Everything runs from the `backend` folder on the hospital PC. One command does the whole migration.

## Before the day
1. Make sure the old server settings are in `backend/.env` (`LEGACY_SQLSERVER_*`) and `DATABASE_URL` points at the Veridian database.
2. Rehearse on a copy or the development database: run the preview, then the full run, check the app, then roll back and fix anything.

## Preview (writes nothing to Veridian)
```
npm run legacy:cutover-all
```
Archives the old system (read-only on the old server) and previews the patients and wards phases.

## The real run
1. Stop staff using the old system (final changes must be in before the archive).
2. Back up Veridian (Settings, Backup).
3. Run:
```
npm run legacy:cutover-all -- --apply --confirm-target=<database name> --backed-up
```
Optional: `--close-stale-open-days=30` imports visits left open for more than 30 days as closed (flagged).
It archives the old system, then applies every phase in order: patients, wards, attendances, admissions, diagnoses, vitals, glucose labs, notes, prescriptions. It stops at the first problem and prints the exact command to resume.
4. Read the SUMMARY at the end: every phase prints a `Reconciliation:` line (legacy count versus imported count).
5. Open a few patients (cash, NHIS, inpatient) and check their visits and diagnoses.

## Resume after a stop
```
npm run legacy:cutover-all -- --apply --confirm-target=<db> --backed-up --run-key=<key> --skip-archive --from=<phase>
```

## Undo
```
npm run legacy:cutover-all -- --rollback --apply --confirm-target=<db>
```
Removes only what the migration imported, in the safe order. Records staff created in Veridian by hand are never touched.

## Adding a phase
Add it to `PHASES` in `src/scripts/cutoverAll.ts` (import order), to `PHASES` in `cutoverLegacyImport.ts`, and to the rollback script.
