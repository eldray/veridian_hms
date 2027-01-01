# Migration runbook: HospitalBooks to Veridian

Everything runs from the `backend` folder on the hospital PC. One command does the whole migration.

## Before the day
1. Make sure the old server settings are in `backend/.env` (`LEGACY_SQLSERVER_*`) and `DATABASE_URL` points at the Veridian database.
2. Rehearse on a copy or the development database: run the preview, then the full run, check the app, then roll back and fix anything.

## Staff accounts and identity links
The first phase imports the archived Medisys usernames from `App_Menu_Users.SysUser_Name` (with documented legacy column fallbacks) before any patient or transaction phase. The default preview explicitly runs `users`, `patients`, then `wards`; its JSON summary records the planned phase list. An empty username extraction is a hard error, not a successful zero-user preview. It preserves exact username spelling, uses reviewed role decisions where available, maps legacy `Clearing Officer` to Veridian `admin` (System Admin) and `Wid-Wife` to `midwife`, and assigns the restricted `records` role when role evidence is missing; conflicting role evidence is stopped for review. Exact existing Veridian accounts are linked without changing them; case-only username collisions are stopped for review. New accounts are active but receive a random, unusable password hash: legacy passwords are never read or copied. Each staff member must complete the administrator-approved password reset flow before signing in.

The cutover importer batches all large target-ID lookups into groups of 500. This is required because PostgreSQL prepared statements support at most 32,767 bind variables; attendance, admission, and related historical lookups must never put the full 33,188-row attendance crosswalk into one `IN` clause. The batching is read-only during previews and is also used by later phases that read attendance-linked records.

The phase writes `App_Menu_Users` to `legacy_entity_map` so the exact legacy username resolves to the target User ID. Patient registration, attendance creation/finalization, diagnoses, vital observations, glucose laboratory results, nursing/medical notes and prescriptions resolve archived actor usernames against that crosswalk. Matching is case-insensitive on the complete username only; it does not fuzzy-match names such as `Abdul.Aziz` and `Amidu.Abdul-aziz`. Missing or unmatched actors use the controlled inactive `legacy-import` account and remain available for reconciliation. Rollback removes only accounts created by this migration, never pre-existing Veridian users, and retains any imported account that has acquired dependent records.

## Read-only admission, ward and bed reconciliation\n\nAfter the admissions preview, run the reconciliation against the same target database and archived run. It does not create, update, delete, or remap admissions, attendances, wards, beds, or legacy crosswalks. It checks the existing imported admission-to-attendance links, resolves archived ward/bed IDs through the existing `legacy_entity_map`, and compares those expected targets with each inpatient attendance's actual ward/bed links. It also verifies that mapped target wards/beds exist and that a linked bed belongs to the linked ward.\n\n```bash\nnpm run legacy:admission-ward-bed-audit -- --run-key=hospitalbooks-recopy-2026-12-17\n```\n\nThe JSON report is written under `backend/reports/legacy-cutover/`. Review every non-zero issue count before proceeding. A `0` ward/bed count in the admissions planner only describes admissions newly planned for creation; it does not reconcile the already-imported admissions. The audit treats `BedID = 0` as no legacy bed assignment, not as a missing-bed migration failure; it reports these separately as `openWithoutLegacyBedAssignment`. `openWithoutBed` is reserved for open stays where HospitalBooks recorded a non-zero bed but the target attendance has no bed link. The report includes the target admission number, discharge date, and target/expected bed numbers to support investigation. It also counts and flags target attendance numbers beginning with `HB-`; imported attendance numbers should use Veridian's native counter, so investigate these records as pre-existing/stale import data before any schema reset and fresh import. This audit is registered as a read-only diagnostic, not an import or rollback phase.\n\n
## Read-only vitals observation grouping audit

HospitalBooks has both the older populated `attendance_vital_dates` / `attendance_vital_signs` structure and newer `Attendance_Vital_Episode` / `Attendance_Vital_Details` tables. The newer episode tables can be empty in the archive, so do not assume they contain historical observations. The current importer creates one Veridian Vitals row per `date_id`. Before changing that behavior or replacing existing imported rows, run the read-only grouping audit:

```bash
npm run legacy:vitals-grouping-audit -- --run-key=hospitalbooks-recopy-2026-12-17
```

The report tests the candidate grouping key of the same legacy attendance and exact `value_date` timestamp, and shows the contributing date IDs, vital IDs, duplicate measurement IDs, `created_on` differences, and how many candidate date IDs are already mapped. It also reports the actual archived row counts for the episode header/detail tables. This is evidence for review only: it does not merge observations or change archive, target Vitals, or crosswalk records. Do not apply a regrouping or remove the already-imported rows until the candidate groups and target-side edits/dependencies have been reconciled.


## Read-only cutover crosswalk integrity audit

After all registered import phases have been previewed, run the archive/crosswalk audit against the same target database and completed archive:

```bash
npm run legacy:cutover-integrity-audit -- --run-key=hospitalbooks-recopy-2026-12-17
```

This read-only report compares archived row counts with existing legacy crosswalk counts by source table and checks target-row existence for supported target models (users, patients, attendances, admissions, wards, beds, diagnoses, vitals, lab tests, nursing notes and medications). It lists unsupported target models and source tables with mappings but no matching archive table rather than guessing. Unmapped source rows are not automatically errors: some source rows are intentionally excluded or belong to other workflows. Review the table-level coverage, missing target IDs, incomplete archive tables and unsupported models. This is a crosswalk integrity check, not a complete clinical relationship/content audit; billing, stock movement, claims and clinical relationship checks remain separate follow-up work. The command does not create, update, delete or remap any operational records or crosswalks.

## Read-only clinical relationship integrity audit

After the crosswalk integrity audit, run the relationship audit against the same completed archive and Veridian target database:

```bash
npm run legacy:clinical-relationship-audit -- --run-key=hospitalbooks-recopy-2026-12-17
```

It checks that mapped attendances, admissions, attendance diagnoses, vitals, lab tests, medications and nursing notes point to parent records represented in the selected migration crosswalk. It also checks that the imported attendance-note alias mappings resolve to existing attendances. A parent not present in this run's crosswalk is reported for review; it may be a pre-existing Veridian parent and is not automatically treated as an orphan. The report is read-only, batches target lookups in groups of 500, and writes JSON to `backend/reports/legacy-cutover/`. It does not repair or remap records. Stock-item, lab-template, billing, claims and stock-movement relationships remain separate audit work.

## Historical laboratory results (read-only review before migration)

The current cutover imports FBS/RBS from `attendance_vital_signs` only. It does not yet import general laboratory results. Those are held in `Attendance_Service` and `attendance_service_results`; do not mark service requests as completed lab results unless a linked result row and compatible result template are present.

Before implementing the general lab-results phase, run these read-only reports against the recopy archive and review the generated JSON files:

```
npm run legacy:service-coverage -- --run-key=hospitalbooks-recopy-2026-12-17
npm run audit:legacy-template-results
npm run audit:legacy-result-templates
npm run report:legacy-clinical-mapping
```

The template-result usage and lab-decision evidence audits default to `hospitalbooks-recopy-2026-12-17`; pass `--run-key=<key>` to inspect another completed snapshot. The reports distinguish service mapping coverage, result-row linkage, template ownership and component compatibility. Candidate name similarity is not clinical approval: specimen, units, reference ranges, result options and historical workflow must be reviewed. These commands do not modify operational records or mapping decisions.

The reviewed service-level mappings for LFT (HospitalBooks service 615 / HINVES10 → INVE74D), Electrolytes (service 644 / HINVES39 → INVE07E), and HBV Profile (service 733 / INVE64D → INVE64D) are maintained by `apply:legacy-confirmed-lab-mappings`. The script pins these three decisions to their exact source service IDs and keeps them at `mappingStatus=review`; this records the service destination but does not approve component-level result conversion or import any historical result rows. Review the dry-run/audit evidence before intentionally applying the mapping decision:

```bash
npm run apply:legacy-confirmed-lab-mappings
npm run apply:legacy-confirmed-lab-mappings -- --apply --confirm-target=veridian_hms
```

This mapping reconciliation is intentionally separate from `legacy:cutover-all`: do not run it automatically on every archive copy. It changes only `legacy_service_mappings`, not source archive rows or operational patient, attendance, billing, pharmacy or laboratory records. General historical lab-result import remains blocked until component conversions are independently reviewed and tested.

Do not apply the new lab phase until its dry-run reconciles source result rows to imported attendances, approved service mappings and compatible target templates. Preserve unmapped or ambiguous results in the archive and report them for review.

## Preview (writes nothing to Veridian)
```
npm run legacy:cutover-all
```
Archives the old system (read-only on the old server) and previews the independent users, patients and wards phases, in that order. Confirm the SUMMARY and `plannedPhases` in `tmp/cutover-all-*.json` include `users` first. Inspect `tmp/cutover-users-dryrun-*.json`: the `accounts` array lists every eligible username, proposed role, action (`create` or exact `link`), target ID when linked, source role evidence, manual role override and issue codes. Review the full list before applying; the summary count and empty review list alone are not sufficient approval.

## The real run
1. Stop staff using the old system (final changes must be in before the archive).
2. Back up Veridian (Settings, Backup).
3. Run:
```
npm run legacy:cutover-all -- --apply --confirm-target=<database name> --backed-up
```
Optional: `--close-stale-open-days=30` imports visits left open for more than 30 days as closed (flagged).
It archives the old system, then applies every registered phase in order: users, patients, wards, attendances, admissions, diagnoses, vitals, glucose labs, services, notes, prescriptions. It stops at the first problem and prints the exact command to resume.

For the historical archive key `hospitalbooks-recopy-2026-12-17` only, and only when the prescriptions phase was actually selected and completed, the command runs two guarded repairs after that phase: first the dispensing-state repair, then the prescription-directions repair. The directions repair re-reads the archived request and lookup rows, prefers the readable frequency description, removes the misleading `Unspecified` dosage/route lookup labels, and updates only records whose direction fields still exactly match the old importer output. It leaves records with changed direction fields untouched and reports them for review. Neither repair changes clinical status beyond the separately guarded dispensing-state correction. New archive runs do not run these historical repairs. The master summary retains key audit totals from both repair steps, including already-repaired/already-correct counts. The dispensing audit distinguishes the expected post-repair state (`prescribed` with no `dispensedAt`) from unexpected status/date values; zero changes with all rows already in the expected state is a successful idempotent result.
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


### Archive-scoped clinical laboratory audits

All clinical mapping and result-template audits must read one completed HospitalBooks archive run. Combining completed archive runs duplicates source service definitions and can inflate mapping and component counts. The default snapshot is `hospitalbooks-recopy-2026-12-17`; pass `--run-key=<key>` when intentionally reviewing another snapshot.

Run the read-only reports against the same snapshot:

```bash
npm run report:legacy-clinical-mapping -- --run-key=hospitalbooks-recopy-2026-12-17
npm run audit:legacy-result-templates -- --run-key=hospitalbooks-recopy-2026-12-17
npm run audit:legacy-template-results -- --run-key=hospitalbooks-recopy-2026-12-17
npm run audit:legacy-lab-decision-evidence -- --run-key=hospitalbooks-recopy-2026-12-17
npm run legacy:service-coverage -- --run-key=hospitalbooks-recopy-2026-12-17
```

Each report must include the selected archive run key and its archived/expected table counts. Do not begin the general historical `lab-results` cutover phase until `Attendance_Service`, `attendance_service_results`, service templates and options reconcile within this single snapshot, and every proposed component conversion has an explicit reviewed rule. These commands are read-only and do not change mappings or operational HMS records.



### Confirmed HospitalBooks service decisions (2026-12-31)
- Source service 1427, `INVE58D` / Post Transfusion Haemoglobin, maps to `INVE60D` Haemoglobin Estimation (HB). It must not map to `INVE58D` Haemoglobin A2 & F Estimation or `INVE59D` Haemoglobin Electrophoresis. Preserve archived result values unchanged.
- Source service 1541, `HSCAN009` / Cystectomy (Ovarian Cyst), maps to procedure `PROC-OBGY01A` Gynaecological Laparotomy. Its diagnosis is **Ovarian cyst**; do not create an “Ovarian cystectomy” diagnosis.
- Source service 5667 / DEXO / Urine Protein 2V maps to `INVE116` Urine Protein and Sugar (Dipstick), as administrator-confirmed on 2026-12-31. Keep it distinct from the 24-hour urine protein test (`INVE02D`, source service 1329). Preserve archived result values unchanged; do not reinterpret dipstick values as 24-hour protein excretion.

## Services phase (lab tests and results)

`--phase=services` turns every legacy service line (`Attendance_Service`) whose service is **mapped** to a Veridian lab test into a lab test on the imported visit. Lines for services that are not mapped, or that map to a non-lab item, are left for later phases and counted as `notLabServiceLines`. Run it after attendances and glucose-labs.

- Result values come from `attendance_service_results`, joined to the old result template names.
- Only the owner-confirmed pairs in `CONFIRMED_FIELD_MATCHES` (LFT, RFT, electrolytes, HBV profile, Retroscreen/HIV screening, cardiac profile) fill Veridian result fields. Numbers must be plain numbers; select fields are filled only when the old value already equals an option. "NON-REACTIVE", "reactive (positive)" and similar wording is **never converted**.
- Every original value, name, unit, range text, comment and result time is also kept in `result.legacy_values`.
- A line with no non-empty recorded result becomes a `cancelled` lab test with a note, so it never shows on today's lab worklists. Empty/whitespace-only result rows remain in the immutable archive and do not count as a completed clinical result.
- Blood-sugar lines already imported from vitals (glucose-labs) are not duplicated.
- Rollback: `npm run legacy:cutover-rollback -- --phase=services` (add `--apply`) removes only the lab tests this phase created.

## Diagnosis names (spelling mistakes)

Legacy diagnoses are matched to Veridian by NAME only. ICD codes are never used. Exact names match automatically;
everything else is held for review. To catch spelling mistakes and small wording differences:

1. `npm run legacy:diagnosis-name-suggestions -- --run-key=<archive run>` (read-only) writes a CSV to `backend/tmp/` with the
   closest Veridian names. Tiers: `spelling` (same words, typos only), `likely`, `possible`, `none`. Names that differ in a
   meaning-changing word (acute/chronic, type 1/2, severe, left/right, with/without...) are never `spelling`.
2. Skim the CSV and put `Y` in `approve` for the rows that are right (or paste suggestion 2/3 text to pick that one).
3. `npm run legacy:diagnosis-name-approve -- --csv=<that file>` (add `--approve-tier=spelling` to also approve every spelling row)
   records the pairs in `legacyDiagnosisNameApprovals.json`. Commit that file.
4. Re-run the diagnoses phase (dry run first). Approved pairs now match by name; nothing is matched fuzzily without approval.
5. Whatever is still unmatched (and used on records) is held for review. To keep every visit's diagnosis, add
   `--create-unmatched-diagnoses` to the diagnoses phase (also accepted by `legacy:cutover-all`). Each distinct unmatched name becomes
   ONE inactive, non-curated Veridian diagnosis with a non-ICD placeholder code `UNVERIFIED-<id>` (legacy ICD codes are not trusted). Inactive
   entries do not appear in the doctors' search. The "Unknown" placeholder is never created. Do this only after the approval round.

## Staff passwords

Old system passwords are never read or copied. To let staff in with a temporary password:

- Set it before the users phase: `LEGACY_DEFAULT_PASSWORD='<temporary>' npm run legacy:cutover-all ...` (or pass `--default-password=` to `legacy:cutover -- --phase=users`). New accounts then get that password and `mustChangePassword`.
- For accounts already imported: `LEGACY_DEFAULT_PASSWORD='<temporary>' npm run legacy:users-default-password` (dry run), then add `--apply --confirm-target=<database>`. Only accounts created by the import are changed; pre-existing Veridian accounts are never touched.
- At first sign-in the app asks for a new password before anything else is shown. Hand the temporary password to staff in person, and use a different one for each go-live.

## What `legacy:cutover-all` includes

Archive, then every registered phase in order (users, patients, wards, attendances, admissions, diagnoses, vitals, glucose labs, services, notes, prescriptions), plus: the owner-confirmed lab service mappings (applied right before services), the guarded prescription repairs (only for the original run key), and a read-only service coverage report at the end. Set `LEGACY_DEFAULT_PASSWORD` first so imported staff can sign in. Do not run `apply:legacy-confirmed-lab-mappings` afterwards: it would put LFT, electrolytes and HBV profile back on review.
