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
It archives the old system, then applies every registered phase in order: patients, wards, attendances, admissions, diagnoses, vitals, glucose labs, notes, prescriptions. It stops at the first problem and prints the exact command to resume.

For the historical archive key `hospitalbooks-recopy-2026-12-17` only, the command runs two guarded repairs after the prescriptions phase: first the dispensing-state repair, then the prescription-directions repair. The directions repair re-reads the archived request and lookup rows, prefers the readable frequency description, removes the misleading `Unspecified` dosage/route lookup labels, and updates only records whose direction fields still exactly match the old importer output. It leaves records with changed direction fields untouched and reports them for review. Neither repair changes clinical status beyond the separately guarded dispensing-state correction. New archive runs do not run these historical repairs. The master summary now retains the key audit totals from both repair steps, including counts for already-repaired/already-correct records, so a rerun can be audited without interpreting the raw console output. The dispensing audit distinguishes the expected post-repair state (`prescribed` with no `dispensedAt`) from unexpected status/date values; zero changes with all rows already in the expected state is a successful idempotent result.
4. Read the SUMMARY at the end: every phase prints a `Reconciliation:` line (legacy count versus imported count).
5. For the vitals phase, review the generated `cutover-vitals-*.json` report before applying. Values outside the configured clinical plausibility ranges are retained verbatim in historical notes and excluded from structured vital fields; fractional pulse/respiration values are also retained in notes because Veridian stores those fields as integers. Incomplete systolic/diastolic blood-pressure readings remain outside the structured BP field and retain their original source units in notes. Resolve flagged records from source evidence rather than normalizing or guessing values. FBS/RBS readings are handled by the separate glucose-labs phase, not duplicated in vitals.
6. Open a few patients (cash, NHIS, inpatient) and check their visits and diagnoses.

## Resume after a stop
```
npm run legacy:cutover-all -- --apply --confirm-target=<db> --backed-up --run-key=<key> --skip-archive --from=<phase>
```

## One-time prescription repair (standalone)
The `legacy:cutover-all` command runs this automatically after the prescriptions phase only when using the original `hospitalbooks-recopy-2026-12-17` run key. If the repair must be reviewed separately, run the dry-run first:
```
npm run legacy:prescriptions-repair
```
After reviewing the report and confirming a database backup, the guarded apply is:
```
npm run legacy:prescriptions-repair -- --apply --confirm-target=veridian_hms
```
It refuses to change data unless the exact expected archive set and lack of downstream dispensing, claim, and stock-transaction links are confirmed. The orchestrator then runs the directions repair using the same archive key; it only updates dosage, frequency and route values that still match the old imported values.

## Undo
```
npm run legacy:cutover-all -- --rollback --apply --confirm-target=<db>
```
Removes only what the migration imported, in the safe order. Records staff created in Veridian by hand are never touched.

## Adding a phase
1. Add the phase once to `src/migration/hospitalbooks/cutoverPhases.ts` in dependency/import order.
2. Add its import handler to `src/scripts/cutoverLegacyImport.ts` and its rollback handler/dependencies to `src/scripts/rollbackLegacyImport.ts`.
3. Add or update the phase's tests and reconciliation output.
4. Update this runbook if the operator sequence, prerequisites, resume behavior, or rollback behavior changes.

Both scripts validate their handler keys against the shared registry, and `legacy-cutover-phase-registry.test.ts` checks that import and rollback stay in sync. Post-phase repairs must be wired into `cutoverAll.ts` with explicit run-key/eligibility guards and documented here; do not silently add a one-off correction to every future archive run.
