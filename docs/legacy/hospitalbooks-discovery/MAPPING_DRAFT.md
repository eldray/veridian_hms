# HospitalBooks to Veridian: draft mapping (PROPOSAL ONLY)

Built from the structure files in this folder and `backend/prisma/schema.prisma`.
Nothing here is applied or confirmed. Per the standing rule, no mapping is used until the
owner confirms it. Legacy values and IDs are preserved exactly; every legacy primary key
is kept as text in the staging layer (`LegacyArchive*` / `LegacyImport*` models).

## Update after row counts (2026-12-16 run)

- `Staff` is empty: build users and clinicians from `User_Defaults` (165) and `physicians` (9).
- `attendance_beds` is empty: admissions and bed days must come from `Attendance` (ward_id, BedID, dates) instead.
- `mch.*` is almost empty (2 bookings, 2 deliveries): treat as low priority or skip.
- Biggest volumes to plan batches for: `attendance_service_results` 222k, `attendance_vital_signs` 161k,
  `CashPostingTable` 144k, `attendance_product_requests` 140k, `inventory` 137k.

## Update after date ranges (2026-12-24)

- Legacy is live today: plan a freeze and final extract at cutover, or a delta load by `Create_Dt`.
- Real history runs 2020-09-01 to now (about 33,000 attendances). Rows dated before 2020-09 or after today are errors; flag, do not drop.
- 2026 holds about 45 percent of all attendances (15,151), so a "last 12 months only" import would still be most of the active patient base.

## Core tables and proposed targets

| Legacy table (key) | Key columns | Proposed Veridian target | Notes / open questions |
| --- | --- | --- | --- |
| `Patients` (`Patient_ID`) | Folder_No, Title_ID, names, Gender_ID (char), Birth_Dt, Age, Mobile_No, address, location, Status_ID, Balance, Balance2, Guid, Photo (image) | `Patient` | Folder_No is the hospital number; check duplicates (`last_folder_no`, `GenAutoDupFolderNo` suggest dup handling). Decide what to do with `Balance`/`Balance2` (computed by `Get_Patient_Bal`). Photo is binary. |
| `Patient_Other_Info` (`Patient_ID`) | Education, Occupation, Marital_Status, Blood_Group, phones, Email, Address, Next_Of_Kin, Next_Of_Kin_Phone | `Patient` (next of kin, occupation, blood group fields) | Lookups `Occupation`, `Marital_Status`, `Blood_Groups`, `Education_Level` need value maps. |
| `Patient_Relatives` (`Relative_ID`) | Relation_ID, names, phones | `Patient` next-of-kin fields, or kept in archive only | Veridian may not model several relatives. |
| `Patient_Cards` (`Card_ID`) | Patient_ID, Payment_Mode_ID, Card_No, Start_Dt, End_Dt, Status_ID | `Patient` insurance fields / `InsurancePlan` | Card_No is probably the NHIS or insurance number. `Payment_Modes` is the scheme lookup. |
| `Attendance` (`Attendance_ID`, 68 cols) | Patient_ID, Card_ID, Billing_Module_ID, OPD_IPD_ID, Attendance_Type_ID, Outcome_ID, Start_Dt/Start_Tm, End_Dt, Status_ID, Diagnosis_ID, Accreditor_ID, ward_id, BedID, physician_id, referral and transfer facility, amt_* totals | `Attendance` (+ `Admission` for IPD) | Biggest table. `OPD_IPD_ID` decides OPD vs IPD. Amount columns are stored totals; compare against line items before trusting. Outcome and Status need maps. |
| `Attendance_Diagnosis` (`ID`) | Attendance_ID, Diagnosis_Dt, Diagnosis_ID, physician_id | `AttendanceDiagnosis` + `Diagnosis` | Legacy `Diagnosis_List` codes vs `WhoIcd10`; `ait.DiagnosisTable` may hold a newer set. |
| `attendance_symptoms`, `attendance_symptoms_notes`, `attendance_diagnosis_notes` | notes, create_by, create_dt | consultation notes on `Attendance` | Free text; keep author and timestamp. |
| `attendance_nurse_notes` | note, note_dt, create_by | `NursingNote` | |
| `attendance_vital_signs` + `attendance_vital_dates` | sign_id, date_id, vital_id, value | `Vitals` | `Vital_Signs` lookup maps vital_id to temperature, BP, etc. Pivot rows into one `Vitals` record per date. |
| `Attendance_Service` (`Attendance_Service_ID`) | Service_ID, FrQ, Unit_Amt, Amt, payer, result, normal, physician_id, CashPostingID, AmountSettled/Left | `ServiceRendered`, then `LabTest` / `Scan` / `Procedure` by service category | Uses existing `LegacyServiceMapping` (Service_ID to ServiceCatalog). `payer` char decides patient vs insurer. |
| `attendance_service_results` | template_id, result, comments | `LabTest` results via `LabTestTemplate` | Existing template-compatibility audits apply. |
| `attendance_product_requests` | product_package_id, qty, dosage, Dose, Frequency, Days, Stopped, EffectDate, EndingDate | `Medication` (prescription) | `Product_Packages` to `StockItem` map needed. Dosage lookups: `DosageTable`, `FrequencyTable`, `ROATable`, `ProductFormTable`. |
| `attendance_drug_admin` | admin_dt, product_package_id, qty, dose, ScheduleID | `MedicationDose` | |
| `attendance_beds`, `beds`, `rooms`, `wards`, `WardBedsTable` | bed_id, start_date, ending_date, rate, days, amt | `Admission`, `Bed`, `Ward`, `WardChargeRecord` | Two bed models exist (old `beds/rooms` and newer `WardBedsTable`); check which is live. |
| `Invoice`, `Invoice_Items` | stock receipts (Supplier_ID, WareHouse_ID, Qty, Unit_Amt, Expiry_Dt) | `Invoice`, `InvoiceItem`, `StockBatch`, `Supplier` | These are supplier/stock invoices, not patient bills. |
| `inventory`, `Item_Tran_Details*`, `Item_Tran_Log`, `Item_Transfer` | stock movements | `StockTransaction`, `StockTransfer`, `StockItemDepartmentBalance` | Stock balances are computed by `fn_inventory_*` functions; import opening balances rather than replaying history. |
| `Products`, `Product_Packages`, `Product_Category` | | `StockItem` | |
| `Patient_Pmt_History` (`Receipt_ID`) + `patient_pmt_history_details` | Amt, Journal_ID, attendance_id, FinancialCategoryID, SessionID | `Payment`, `PaymentAllocation` | |
| `CashPostingTable` (`CashPostingID`) | Debit, Credit, AttendanceID, ReceiptID, AmountCharged/Paid/Due, IsWriteOff | ledger source for `Bill`/`Payment` reconciliation | Likely the true financial ledger since Nov 2019; verify against receipts. |
| `nhis_claims`, `nhis_claim_*`, `NHISCCC*`, `NightlyNHIS*` | claim form rows | `InsuranceClaim`, `InsuranceClaimItem`, `ClaimBatch` | Claims are denormalised (name, dob, gdrg per row); archive first, import only if wanted. |
| `Service_List`, `Service_Tariff`, `Tariff_Codes`, `charge_codes` | | `ServiceCatalog`, `ServicePricing`, `GDRGTariff` | Already handled by the service migration. |
| `Staff`, `physicians`, `User_Defaults`, `UserRolesTable`, `App_Menu_Users` | | `StaffProfile`, `User`, `Role` | Identity and user crosswalk scripts already exist. Passwords must not be imported. |
| `mch.*` | Booking, AntenatalRecord, DeliveryOutcome, PostNatal, HIVExposedBabies, IPTp, Tetanus | `AntenatalBooking`, `ANCVisit`, `DeliveryRecord`, `NewbornRecord`, `PostnatalRecord`, `ImmunizationRecord` | Separate schema with its own lookups (`YesOrNoTable`, `NormalOrAbnormalTable`, `TrimesterTable`). |
| `Rooster*` | duty roster | `Shift` | Low priority. |
| `TheatreScheduleTable`, `SurgeonTable`, `TocTable` | | `Procedure` / theatre records | Check Veridian support. |

## Suggested import order

1. Lookups and value maps (gender, status, outcome, payment mode, billing module, attendance type).
2. Staff, physicians, wards and beds.
3. Service, drug and diagnosis catalogues (use confirmed mappings only).
4. Patients, cards, other info.
5. Attendances, then diagnoses, notes, vitals.
6. Services and results, prescriptions and administration, admissions and bed days.
7. Payments, cash postings and balances (reconcile against legacy totals).
8. Stock opening balances.
9. NHIS claims history and MCH, if wanted.

## Things to resolve first

- Row counts and date ranges per core table (needs the archive copy).
- Definitions of the triggers and functions that compute billing, balances and bed charges.
- Which legacy tables are really in use (copies, `Hams*`, `Temp*` look abandoned).
- Whether to import full clinical history or only a recent window plus the archive for lookup.
