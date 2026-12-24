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
