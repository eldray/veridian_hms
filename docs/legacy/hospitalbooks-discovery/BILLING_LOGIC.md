# How the legacy system calculates bills and balances

Read from the exported definitions in `definitions/` (views, functions, procedures, triggers; 55, 239, 682 and 88 objects).
Statements below come from the SQL text. Anything marked "to verify" needs a check against data.

## Billing

- **Bills are computed, not stored.** `fn_patient_bill(attendance_id)` = sum of patient share of services (`fn_attendance_services.amt_p`)
  plus patient share of items/drugs (`fn_attendance_items.amt_p`). Only attendances whose status has `has_value = 1` count.
- **Payer per service line** comes from `get_attendance_service_payer`: no accreditor on the attendance means patient (`P`);
  an accreditor with no exemption row for the service and billing module means accreditor (`A`); otherwise the latest exemption row
  (by `effect_date <= Service_Dt`) decides through `accreditor_service_exempts_status.switch` (1 = patient, else accreditor).
  The `payer` column on `Attendance_Service` is filled by the `trg_attendance_service_insert` trigger.
- **Unit price** on `Attendance_Service` is set by the same trigger from `fn_service_list(tariff_code_id, getdate())`, and
  re-priced by `trg_attendance_update` when `OPD_IPD_ID` changes (new tariff from `Payment_Modes.OPD/IPD_Tariff_Code_ID`).
  So the stored `Unit_Amt` and `Amt` are the historic charge; do not reprice on import.
- **Capitation / principal charge:** when `Attendance.Charge_Principal = 1` the accreditor (NHIS) amount for services is the
  **maximum** single line (`max(amt_a)`), not the sum. This is how NHIS G-DRG claims bill one tariff per attendance.
- Drugs and consumables come from `fn_attendance_item_types` (not yet reviewed), also split by payer `P` / `A`.
- `Attendance` also stores totals (`Amt_Product`, `amt_service`, `amt_lab_*`, `Amt_Patient`). Treat them as snapshots and
  reconcile against the computed values before trusting them.
- **Bed charges are buggy:** `fn_get_attendance_bed_amt` has `WHERE @attendance_bed_id = @attendance_bed_id`
  (always true), so it returns the rate for an arbitrary bed row. `attendance_beds` is empty, so this does not matter for the import,
  but do not reuse that function.

## Balances and the cash ledger

- `CashPostingTable` is the ledger: `Debit`, `Credit`, `AttendanceID`, `ReceiptID`, `PatientID`, `ParentID`, `IsWriteOff`.
- `Get_Patient_Bal`: opening and closing balance = `sum(Credit) - sum(Debit)` over `CashPostingTable` for the patient up to a date;
  current balance = `PatientAccountTable.Balance`. So **a positive balance means the patient is in credit**.
- `Patients.Balance` / `Balance2` are old denormalised copies. Prefer `PatientAccountTable.Balance`, and verify it equals
  `sum(Credit) - sum(Debit)` per patient (to verify).
- Triggers `TriggerCashPostingInsert/Update/Delete` copy every change into `TransTable`, `TransPostingsTable`, `TransWriteOffTable`
  and `TransSummationTable`, and recompute balances, write-offs and `AmountPaid/AmountDue/RefundDue` in the posting tree
  (`ParentID`). These trigger-maintained columns must be imported as stored, not recalculated.
- `VW_Patient_Amt` (older statement view) combines `Patient_Pmt_History` with `Payment_Journal.Value` sign and attendance bills.
  It predates `CashPostingTable` (Nov 2019); real data starts Sept 2020, so `CashPostingTable` is the source.

## Patient, card and attendance rules (trigger side effects)

- `trg_patients_insert`: generates `Folder_No` (`get_folder_no`, `last_folder_no`), forces a 10-digit mobile (bad ones become
  `0240000000`), creates `Patient_Other_Info`, a `PatientAccountTable` row and a default **CASH card** with a random 3 digit suffix and
  a 300-year expiry. So many `Patient_Cards` rows are auto-created cash cards, not insurance cards. Import only
  `Payment_Mode_ID = 2` (NHIS) and other insurance cards as insurance identities.
- `TRG_ATTENDANCE_INSERT`: rejects use of expired or blocked cards and a second open claim per card, creates an
  `Attendance_Visits` row, an `Item_Tran_Log` dispensary log and an `AttendanceCards` snapshot of the card at visit time.
  `Attendance_Visits`, `AttendanceCards` and `Attendance` therefore have the same row count (33,188 at the 16 Dec profile).
- `trg_attendance_update`: blocks edits when the attendance status has `allow_update = 0` (closed claims are frozen).
- Sentinel and placeholder values to expect: mobile `0240000000`, card expiry about 300 years ahead, dates far in the future.

## Consequences for the importer

1. Import stored amounts and postings exactly; never recompute with Veridian logic (preserve legacy values).
2. Keep `payer` (`P`/`A`), `Charge_Principal`, `Billing_Module_ID`, `Tariff_Code_ID`, `Accreditor_ID` on each line so
   NHIS vs patient shares can be rebuilt and compared.
3. After import, reconcile per attendance: `fn_patient_bill` equivalent (sum of `amt_p` for services and items) vs `Attendance.Amt_Patient`,
   and per patient: `sum(Credit) - sum(Debit)` vs `PatientAccountTable.Balance`. Report mismatches; do not fix silently.
4. Skip auto-generated cash cards as insurance records; keep them in the archive.
5. Views like `VW_Patient_*`, `VWPatientSearch` and `vw_alerts` are display only and need no migration.

## Still to read

`fn_attendance_item_types` (drug payer and cost logic), `fn_service_list` and `branch_service_cost` (tariff lookup),
the NHIS claim procedures (`nhis_*`, `NightlyNHIS*`), and the stock triggers on `Item_Tran_Details*`.
