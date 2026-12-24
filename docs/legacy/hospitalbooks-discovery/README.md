# HospitalBooks (legacy SQL Server) schema discovery

Metadata-only discovery output for the old hospital system, saved here so the
migration into Veridian HMS can be continued later. **Contains no patient or
financial data**, only object names and structure.

## Source

| Item | Value |
| --- | --- |
| Database | `HospitalBooks` |
| Server | `FCHLIVESVR` |
| Captured | 2026-12-24 09:40:35.653 |
| Last value in the capture header | `100` (most likely the database compatibility level, i.e. SQL Server 2008 mode; not confirmed) |

Captured by the owner (Emmanuel Appiah) from the live server using read-only
metadata queries. Do not run any import or test against the live database.

## Files

| File | Contents | Rows (excl. header) |
| --- | --- | --- |
| `tables.tsv` | Every user table with created and modified dates (schemas `ait`, `dbo`, `mch`, `rpt`, `tmp`) | 367 |
| `columns.tsv` | All columns: position, type, length, precision, scale, nullable, identity, default | 3,099 |
| `constraints.tsv` | Primary key, unique and check constraints with key columns | 704 |
| `foreign-keys.tsv` | Declared foreign keys (child to parent, column level) | 570 |
| `indexes.tsv` | Indexes with key and included columns | 706 |
| `views.tsv` | Views (`dbo` and `mch`) | 55 |
| `stored-procedures.tsv` | Stored procedures with created and modified dates | 693 |
| `functions.tsv` | Scalar and table-valued functions | 239 |
| `triggers.tsv` | Triggers with parent table and disabled flag | 87 |
| `row-counts.tsv` | Exact row count per table from the `legacy:profile` run of 2026-12-16 (366 tables, 2,747,978 rows in total) | 366 |
| `date-ranges.tsv`, `yearly-counts.tsv` | Min/max dates and yearly counts for core tables, captured 2026-12-24 12:20 | 16 / 37 |
| `tables-copies-and-temp.tsv` | Tables that look like backups, copies, `temp_*` or `Hams*` leftovers (probably not worth migrating) | 39 |
| `tables-lookup-candidates.tsv` | Tables flagged as small lookup or reference candidates; the list also includes some copy/temp tables, so review before use | 186 |

All files are tab separated with a header row.

## Observations so far (from names and dates only, not yet verified)

- Most recent activity is on 2025-10-08 to 2025-10-10 (`Attendance`,
  `Attendance_Service`, `Patients`, `Patient_Cards`, `CashPostingTable`,
  `Item_Tran_Details_2`, `inventory`, `requests`). Treat those as the live core.
- Main clinical tables: `Attendance`, `Attendance_Diagnosis`,
  `attendance_diagnosis_notes`, `attendance_symptoms`, `attendance_symptoms_notes`,
  `attendance_nurse_notes`, `attendance_drug_admin`, `attendance_product_requests`,
  `Attendance_Service`, `attendance_service_results`, `attendance_vital_signs`,
  `Attendance_Vital_Episode`, `attendance_beds`, `AttendanceODQTable`,
  `AttendancePhysicalExamTable`, `MedicalNotesLogTable`, `TheatreScheduleTable`, `SurgeonTable`.
- Patients: `Patients`, `Patient_Cards`, `Patient_Other_Info`, `Patient_Relatives`, `Patient_Fingers`.
- Billing and cash: `Invoice`, `Invoice_Items`, `Patient_Pmt_History`,
  `patient_pmt_history_details`, `Payment_Journal`, `CashPosting*`, `Trans*`, `PatientAccountTable`.
- Stock and pharmacy: `inventory`, `Item_Tran_Details*`, `Item_Tran_Log`, `Item_Transfer`,
  `Products`, `Product_Packages`, `request*`, `WareHouses`.
- Catalogues and tariffs: `Service_List`, `Service_Tariff`, `Product_Tariff`, `Diagnosis_List`,
  `Tariff_Codes`, `charge_codes`, `Accreditors` and the exemption tables.
- NHIS: `nhis_claims`, `nhis_claim_*`, `NHISCCC*`, `NightlyNHIS*`, view `vw_nhis_claims`.
- Maternal and child health lives in the `mch` schema (booking, antenatal, delivery, postnatal, HIV-exposed babies).
- Morbidity reporting tables are in `rpt` and `dbo.Mobidity*`.
- Staff and access: `Staff`, `Staff_*`, `physicians`, `User_Defaults`, `UserRolesTable`, `App_Menu_Users`, `Rooster*`.
- Business logic is heavy in the database: 693 stored procedures, 239 functions and 87
  triggers (for example `fn_attendance_charge*`, `fn_patient_bill`, `Get_Patient_Bal`,
  and triggers on `Attendance`, `Attendance_Service`, `Invoice`, `inventory`,
  `CashPostingTable`). Billing totals and balances may be computed by these, so the
  importer must not assume the stored values are the only source of truth.
- Hospital-specific `ait` schema (`DiagnosisTable`, `DrugTable`) was created 2025-10-08.

## Row counts (run of 2026-12-16, see `row-counts.tsv`)

| Table | Rows | Table | Rows |
| --- | ---: | --- | ---: |
| `Patients` | 16,529 | `Attendance` | 33,188 |
| `Patient_Cards` | 30,735 | `Attendance_Diagnosis` | 53,043 |
| `Patient_Other_Info` | 16,529 | `Attendance_Service` | 62,055 |
| `Patient_Relatives` | 551 | `attendance_service_results` | 222,650 |
| `attendance_vital_signs` | 161,223 | `attendance_product_requests` | 140,452 |
| `attendance_nurse_notes` | 17,578 | `attendance_drug_admin` | 52,680 |
| `attendance_symptoms` | 22,618 | `MedicalNotesLogTable` | 78,856 |
| `CashPostingTable` | 144,456 | `Patient_Pmt_History` | 25,129 |
| `patient_pmt_history_details` | 63,761 | `nhis_claims` | 983 |
| `inventory` | 137,045 | `Item_Tran_Details_2` | 128,745 |
| `Service_List` | 2,523 | `Service_Tariff` | 9,235 |
| `Diagnosis_List` | 1,636 | `Products` / `Product_Packages` | 1,127 / 1,129 |

Findings that change the plan:

- Empty tables: `Staff` (0), `attendance_beds` (0), `mch.AntenatalRecordTable` (0); `mch.BookingTable` and
  `mch.DeliveryOutcomeTable` have 2 rows each. So staff come from `User_Defaults` (165) and
  `physicians` (9), inpatient bed history is not in `attendance_beds`, and MCH is effectively unused
  (maternity is probably recorded as ordinary attendances).
- `wards` 14, `WardBedsTable` 17, `beds` 4, `rooms` 3: tiny, can be mapped by hand.
- `Attendance_Visits`, `AttendanceCards` both have 33,188 rows (one per attendance); likely 1:1 side tables.
- `Hams*`/`TempHams*` tables (about 70k rows) look like an earlier migration; probably not needed.
- `CashPostingTableCopy` (86k) and `patient_pmt_history_copy` (16k) are copies, not sources.
- `nhis_claims` is small (983), so claims history can be archived and imported late or skipped.
- Date ranges were captured later (2026-12-24, see `date-ranges.tsv` and `yearly-counts.tsv`), see below.

## Date ranges (captured 2026-12-24)

- **The legacy system is still in daily use.** Patients, cards, attendances, results and payments all have rows
  created today. Counts moved since 16 Dec (Patients 16,529 to 16,586, Attendance 33,188 to 33,370), so the
  migration needs a final cutover (freeze, last extract) or a delta load.
- Real data starts on 2020-09-01 (earliest `Attendance.Create_Dt`, `Patient_Pmt_History`, `Invoice`, results).
  Patients enrolled 2018-03-24 (1 row) is a leftover from the Hams migration.
- Attendances by start year: 2020 2,414; 2021 5,382; 2022 2,371; 2023 2,658; 2024 3,514; 2025 1,861;
  **2026 15,151**. Patients enrolled in 2026: 8,658 (mostly registration activity this year).
- **Bad dates exist and must be handled, not dropped:** 3 attendances start in 2000 and 16 in 2011; 
  `Attendance_Diagnosis`, `Attendance_Service` and `attendance_product_requests` run up to 2212-11-19;
  `CashPostingTable` has about 190 rows dated 2040 to 2212 and 14 rows in 2000 to 2011;
  `attendance_nurse_notes` runs to 2080, `attendance_drug_admin` to 2129, `nhis_claims` to 2113.
  These look like typing or clock errors. Rule: keep the legacy value in the archive, flag the row for review,
  and do not silently correct it. Use `Create_Dt` (system time) as a cross-check where the business date is implausible.

## Definitions (captured 2026-12-24)

`definitions/views.sql`, `functions.sql`, `procedures.sql` and `triggers.sql` hold the SQL text of the legacy objects.
`BILLING_LOGIC.md` summarises how bills, balances, payer split and key triggers work.

## Related tooling already in the repo

`backend/src/scripts/discoverLegacySqlServer.ts` (`npm run legacy:discover`),
`archiveLegacySqlServer.ts` (`legacy:archive`), the profile and reconcile scripts, and
`docs/migrations/legacy-service-migration.md`. Mapping files are applied only after
the owner confirms them.

## Next steps (to pick up later)

1. Get row counts per table (and min/max dates for the core tables) to decide what is
   worth migrating, using the archive run rather than the live server.
2. Read the definitions of the key triggers and functions (billing, balance, bed charges) to
   understand computed values.
3. Build a table-to-Veridian mapping sheet: patients, attendances, vitals, diagnoses,
   services and results, prescriptions and dispensing, invoices and payments, NHIS claims, MCH.
4. Write the importer against a copy of the data, preserve legacy IDs and values exactly,
   and verify with counts and totals before anything touches production.
