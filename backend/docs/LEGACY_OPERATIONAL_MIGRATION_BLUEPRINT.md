# HospitalBooks operational migration blueprint

## Status and evidence boundary

This blueprint is based on the read-only metadata discovery report generated from `FCHLIVESVR/HospitalBooks` on 2026-12-09.

The inventory contains 366 user tables, 3,093 columns, 571 declared foreign keys and approximately 2,737,113 rows. The report used SQL Server partition metadata (`exactCounts: false`), so the row totals are estimates for planning, not reconciled exact counts. No source row contents were read during discovery.

The source classifier is a first-pass grouping only. It is not a migration decision and must not be treated as proof that every table in a category is operational data. There are 39 tables without declared primary keys; these need a stable composite key or an explicit quarantine/skip decision.

The existing `migrate:legacy` workflow preserves 16 service-related tables in legacy staging. It does not import historical patients or transactions into operational Veridian tables.

## 1. Candidate source domains

The following are source-table candidates identified in the inventory. Row counts below are metadata estimates.

### Patient identity and registration

| Source table | Estimated rows | Initial interpretation |
|---|---:|---|
| `dbo.Patients` | 16,465 | Main patient registration record; PK `Patient_ID` |
| `dbo.Patient_Cards` | 30,607 | Patient card / membership records |
| `dbo.Patient_Other_Info` | 16,465 | Supplemental patient demographics |
| `dbo.Patient_Relatives` | 551 | Relative / next-of-kin records |
| `dbo.PatientAccountTable` | 16,465 | Patient account linkage |
| `dbo.PatientBalanceTable` | 7,500 | Patient balance snapshot; reconcile against transaction ledger |
| `dbo.Patient_Pmt_History` | 25,054 | Patient payment history |
| `dbo.patient_pmt_history_details` | 63,624 | Payment history detail |
| `dbo.queue_patients` | 22,737 | Queue/registration activity, not automatically a patient master |
| `dbo.queue_patient_history` | 100,416 | Queue history |
| `dbo.HamsPatientInfo` | 70,090 | Legacy HAMS staging/alternate patient source; no PK |
| `dbo.HamsSponsoredPatients` | 66,081 | Sponsored patient/card staging; no PK |
| `dbo.HamsPatientFolder` | 0 | Empty legacy table; no PK |

The three 16,465-row tables (`Patients`, `Patient_Other_Info`, `PatientAccountTable`) appear to be related by patient identity, but that relationship must be confirmed from the discovered column/FK definitions and profiling before choosing a canonical source. HAMS and temporary tables may overlap or contain duplicate/invalid records; they must not be blindly appended to `Patients`.

### Attendance and clinical history

| Source table | Estimated rows | Initial interpretation |
|---|---:|---|
| `dbo.Attendance` | 32,982 | Main attendance/visit header; PK `Attendance_ID`; links to `Patient_ID` |
| `dbo.Attendance_Visits` | 32,982 | Visit/card companion record; verify one-to-one relationship |
| `dbo.AttendanceCards` | 32,982 | Attendance/card companion; verify one-to-one relationship |
| `dbo.Attendance_Diagnosis` | 52,672 | Diagnoses attached to attendance |
| `dbo.attendance_diagnosis_notes` | 9,916 | Diagnosis notes |
| `dbo.attendance_symptoms` | 22,572 | Attendance symptoms |
| `dbo.attendance_symptoms_notes` | 5,195 | Symptom notes |
| `dbo.attendance_nurse_notes` | 17,578 | Nursing notes |
| `dbo.attendance_treatment_notes` | 0 | Empty treatment notes table |
| `dbo.attendance_vital_dates` | 129,114 | Vital date/episode grouping |
| `dbo.attendance_vital_signs` | 160,183 | Recorded vital signs |
| `dbo.AttendanceODQTable` | 16,721 | Other clinical/assessment data; inspect columns |
| `dbo.AttendancePhysicalExamTable` | 2,952 | Physical examination entries |
| `dbo.attendance_drug_admin` | 52,348 | Medication administration history |
| `dbo.attendance_fluids` | 476 | Fluid chart entries |
| `dbo.attendance_product_requests` | 139,528 | Product/medicine requests |
| `dbo.Attendance_Service` | 61,784 | Attendance service requests/charges; already included in service staging |
| `dbo.attendance_service_results` | 221,674 | Service result records; already included in service staging |

The attendance header contains patient, card, billing module, OPD/IPD, diagnosis, attendance type, outcome, start/end dates and status fields. It also contains a ward reference. The separate `Attendance_Diagnosis` table has a declared FK to `Attendance` and `Diagnosis_List`. This gives a reliable initial parent-child import order.

Do not use the single `Attendance.Diagnosis_ID` field as a substitute for the full `Attendance_Diagnosis` history; preserve all linked diagnoses.

### Pharmacy and inventory

| Source table | Estimated rows | Initial interpretation |
|---|---:|---|
| `dbo.inventory` | 136,095 | Stock movement/transaction ledger candidate |
| `dbo.inventory_batch_display` | 4,589 | Batch/lot display records |
| `dbo.inventory_product_display` | 1,903 | Product display records |
| `dbo.Suppliers` | 86 | Supplier master |
| `dbo.nhis_claim_drugs` | 3,423 | NHIS claim drug lines |
| `dbo.temp_drugs` | 603 | Temporary drug catalogue; review |
| `dbo.temp_drug_exempts` | 26 | Temporary exemption records |
| `dbo.temp_drugs_exempt` | 59 | Temporary exemption records |
| `dbo.TempDrugTopUps` | 910 | Top-up staging; no PK |
| `ait.DrugTable` | 0 | Empty decision-support table |

The inventory table includes transaction date, warehouse, invoice item, product package, quantity, rate, transaction type, payer and amount fields. Treat it as a ledger candidate, not as a current stock balance. Reconstruct stock only after identifying opening balances, receipts, issues, returns, adjustments, expiry/batch movements and warehouse semantics. Do not create operational stock by importing both the ledger and a balance snapshot.

The product catalogue and package tables are in the wider catalogue group and need a dedicated crosswalk to Veridian's existing medicine/product records. Do not create duplicate medicines where an approved Veridian item already exists.

### Billing, payments and NHIS claims

| Source table | Estimated rows | Initial interpretation |
|---|---:|---|
| `dbo.CashPostingTable` | 144,171 | Cash/payment posting ledger candidate |
| `dbo.CashPostingSessionItemTable` | 68,089 | Cashier session line items |
| `dbo.CashPostingSessionTable` | 26,685 | Cashier session headers |
| `dbo.Invoice` | 574 | Supplier/purchase invoice header (confirm before mapping to patient billing) |
| `dbo.Invoice_Items` | 4,277 | Supplier/purchase invoice items (confirm semantics) |
| `dbo.Patient_Pmt_History` | 25,054 | Patient payment history |
| `dbo.patient_pmt_history_details` | 63,624 | Payment detail lines |
| `dbo.nhis_claims` | 978 | NHIS claim header/form records |
| `dbo.nhis_claim_diagnosis` | 1,199 | NHIS claim diagnosis lines |
| `dbo.nhis_claim_drugs` | 3,423 | NHIS claim drug lines |
| `dbo.nhis_claim_investigations` | 1,294 | NHIS claim investigation lines |
| `dbo.nhis_claim_procedures` | 31 | NHIS claim procedure lines |
| `dbo.NightlyNHISTable` | 22 | NHIS nightly integration records |

Financial migration must preserve the source transaction reference, payer, amount, date, receipt/reference number, reversal/void state and links to attendance or invoice wherever available. Patient balance snapshots must be reconciled to the transaction ledger; never import both as additive transactions. Supplier invoices must not be mistaken for patient invoices.

### Diagnostics, procedures and theatre

| Source table | Estimated rows | Initial interpretation |
|---|---:|---|
| `dbo.service_result_options` | 3,727 | Service result options |
| `dbo.service_result_templates` | 2,663 | Result templates |
| `dbo.service_result_types` | 2 | Result type lookup |
| `dbo.RESULTS` | 47 | Results table; inspect relationship |
| `dbo.PhysicalExamResultTable` | 887 | Physical exam result values |
| `dbo.TheatreScheduleTable` | 9 | Theatre schedule records |
| `dbo.nhis_claim_investigations` | 1,294 | NHIS investigation claim lines |
| `dbo.nhis_claim_procedures` | 31 | NHIS procedure claim lines |

The service requests/results are already represented in the service-staging phase. Their later operational activation must use the approved service mappings and must not create duplicate service requests. Theatre schedules and physical-exam entries need separate review against Veridian's existing theatre and clinical models.

### Inpatient, ward and maternal care

| Source table | Estimated rows | Initial interpretation |
|---|---:|---|
| `dbo.wards` | 14 | Ward master |
| `dbo.WardBedsTable` | 17 | Bed records, with attendance and ward references |
| `dbo.beds` | 4 | Bed master/alternate model |
| `dbo.bed_types` | 3 | Bed type lookup |
| `dbo.bed_status` | 2 | Bed status lookup |
| `dbo.attendance_beds` | 0 | Empty attendance-bed table |
| `mch.AntenatalRecordTable` | 0 | Empty antenatal record table |
| `mch.BookingTable` | 2 | Maternal booking records or lookup; inspect schema |
| `mch.DeliveryOutcomeTable` | 2 | Delivery outcome records or lookup; inspect schema |
| `mch.ChildPostNatalRecordsTable` | 6 | Child postnatal records |
| `mch.MomPostNatalRecordsTable` | 0 | Empty maternal postnatal table |
| `mch.HIVExposedBabiesTable` | 6 | HIV-exposed baby records |

The category summary shows only 73 rows in the automatically classified inpatient/specialty group. That does **not** prove there is no admission history: `Attendance` itself contains OPD/IPD and ward fields, and some related tables are classified under other categories. A dedicated scan of all 366 table names and admission/ward-related columns is required before deciding whether inpatient history is complete or only partially represented.

The MCH schema contains both small lookup tables and a few record tables. Confirm actual row semantics and foreign keys before treating small row counts as clinical history.

## 2. Proposed dependency order

The import should be dependency-driven, not alphabetical:

1. **Reference/catalogue data:** branches, billing modules, attendance types/status/outcomes, diagnosis list, service/product/package catalogue, payment modes, warehouses, suppliers, wards, beds, and MCH supporting lookups. Map to existing Veridian catalogues; do not duplicate.
2. **Patient identity:** canonical patient rows and stable legacy patient IDs; then cards, other info, relatives and account links.
3. **Attendance headers:** import each legacy `Attendance_ID` once and preserve it as a unique external legacy key.
4. **Clinical children:** diagnoses, diagnosis notes, symptoms, vital dates/signs, nursing notes, physical exams, ODQ/clinical entries, fluids and drug administration.
5. **Service/diagnostic history:** link existing staged service rows to the matching attendance and approved service crosswalk; then result rows and templates. Avoid a second copy of the 16 service staging tables.
6. **Medication and stock history:** product/package crosswalk, suppliers, purchase receipts, stock ledger, dispensing/request/admin records, batches and warehouses. Reconcile stock separately from historical dispense records.
7. **Inpatient and MCH:** wards/beds, admission/bed episodes, theatre, antenatal, delivery, postnatal and related records after all parent attendance/patient links exist.
8. **Financial history:** patient charges, cash postings, payment history, reversals and NHIS claim headers/lines. Reconcile per attendance and in aggregate before enabling any operational balance.
9. **Ancillary and uncertain tables:** import only after their purpose and ownership are confirmed; otherwise retain in legacy staging with a documented exclusion reason.

## 3. Required profiling before operational import

Create a Node.js/TypeScript read-only profiler that returns aggregate results only (no patient names, phone numbers, Ghana Card/NHIS numbers, free-text notes, prescriptions, clinical values or payment references):

- Exact row counts for the selected source tables.
- Null counts for primary/foreign key columns.
- Duplicate counts for proposed natural/composite keys.
- Orphan counts for each declared relationship and each inferred relationship used by the import.
- Min/max dates by table where date columns exist.
- Counts of invalid dates, negative quantities, negative/zero amounts and unsupported enum/code values.
- Per-table importability status: ready, needs mapping, needs duplicate resolution, has orphan links, empty, or excluded.
- No raw sample rows in logs or reports.

Use SQL aggregate queries only. If a value-level inspection is genuinely needed to resolve a mapping, add a separate explicit, bounded preview that masks identifiers and free text by default and requires an operator-selected table/columns. Do not silently export patient-level records.

## 4. Mapping and identity rules

- Preserve the source primary key in a dedicated legacy source identifier field or crosswalk table; never assume source integer IDs can be reused as Veridian primary keys.
- Use a stable key of source system + source schema + source table + source primary key.
- For tables without a primary key, define and test a deterministic composite key. If no reliable key exists, quarantine the table; do not invent row identity based on row order.
- Resolve patient duplicates using verified identifiers and explicit review rules. Never merge solely on similar names or phone numbers.
- Preserve attendance-to-patient relationships and all one-to-many clinical child records.
- Keep historical clinical facts as historical facts. Do not create new diagnoses from prescriptions or inferred indications.
- Preserve source dates/times and document timezone assumptions; do not silently shift dates.
- Preserve monetary amounts as decimals and source currency context. Do not recompute historical charges from current tariffs.
- Store unmapped codes and rejected rows in a rejection report with source keys and reason, without losing the original staged source payload.

## 5. Safety, execution and reconciliation

The future operational importer must have separate commands:

- `npm run legacy:profile` — read-only aggregate profiling of exact counts, declared-key nulls, declared FK orphans and date ranges.
- `npm run legacy:logical-profile` — read-only aggregate profiling of patient/card/attendance link candidates, linkage-key nulls, suspicious date counts and tables without primary keys.
- `npm run legacy:plan` — produce a mapping/rejection plan without writes.
- `npm run legacy:preview` — bounded dry-run of the approved mappings.
- `npm run legacy:import` — explicit production import; never called by core seed.
- `npm run legacy:verify` — reconcile source, staged, imported, skipped and rejected counts plus financial totals.

Implemented on this migration branch: `legacy:discover`, the read-only `legacy:profile` aggregate profiler, and `legacy:logical-profile` for inferred patient/card/attendance relationship candidates and date anomalies, alongside the existing service-specific `migrate:legacy*` commands. The remaining `legacy:plan`, `legacy:preview`, operational `legacy:import` and full `legacy:verify` commands are still planned and must not be treated as implemented.

Before production import: take a verified SQL Server backup and PostgreSQL backup, run against a disposable database, review duplicate/orphan reports, reconcile patient and attendance counts, reconcile stock by product/warehouse/batch, reconcile financial totals by date/payer/attendance, and obtain explicit approval. Use checkpointed, idempotent batches with resumability and a rollback/recovery procedure. Do not modify the SQL Server source.

## 6. Current completion boundary

Completed:
- Read-only inventory of all 366 SQL Server user tables.
- Metadata capture of columns, types, nullability, identity/computed flags, primary keys, foreign keys and estimated row counts.
- Existing 16-table service staging and its reconciliation verification.

Not completed:
- Exact row-count reconciliation.
- Aggregate data-quality profiling.
- Full field-level source-to-Prisma mapping.
- Duplicate/orphan resolution.
- Historical patient/attendance/clinical/pharmacy/diagnostic/inpatient/financial import into operational Veridian tables.
- Production import and post-import verification.

The inventory is a reliable starting point, not evidence that historical operational migration is complete.


## 7. Current Veridian Prisma target candidates

The current branch's `backend/prisma/schema.prisma` contains the following operational models. These are candidate targets only; each mapping still needs field-level validation and enum/user resolution.

| Legacy source domain | Existing Veridian model candidates | Key mapping constraint |
|---|---|---|
| `dbo.Patients` and related identity tables | `Patient`, `CounterClient` | `Patient.folderNumber` is unique; `registeredBy`, contact, address, date of birth and gender are required. Do not convert unregistered counter-only people into registered patients. |
| `dbo.Attendance`, `Attendance_Visits`, `AttendanceCards` | `Attendance` | Target requires unique `attendanceNumber`, `attendanceType`, `dateTime`, `paymentMode` and `createdById`. Exactly one patient or counter-client identity must be selected. Legacy attendance identity must be preserved in a crosswalk. |
| `dbo.Attendance_Diagnosis`, `dbo.Diagnosis_List` | `Diagnosis`, `AttendanceDiagnosis`, `WhoIcd10` | Target diagnosis ICD code is unique; target attendance diagnosis requires a valid diagnosis and user. Never infer diagnoses from medicines or symptoms. |
| `dbo.Attendance_Vital_Details`, `attendance_vital_signs`, `attendance_vital_dates` | `Vitals` and relevant clinical fields | Preserve original measurement timestamps and units; normalize only with a documented conversion. |
| `attendance_nurse_notes`, symptoms, examination and treatment notes | `NursingNote`, `Attendance` clinical note fields, related EMR models | Preserve authorship/time where available. Do not collapse multiple dated notes into one overwritten narrative. |
| `Attendance_Service`, `attendance_service_results` | `ServiceRendered`, `LabTest`, `Scan`, `Procedure` and service staging crosswalk | First resolve service identity/type and approved catalogue mapping. Do not duplicate service requests already staged or activate one service into multiple operational modules. |
| `attendance_product_requests`, `attendance_drug_admin` | `Medication`, `StockTransaction` | Distinguish requested, dispensed and administered quantities/events. A request is not proof of dispensing or administration. |
| `dbo.wards`, `WardBedsTable`, `dbo.beds` | `Ward`, `Bed`, `WardChargeRecord` | Resolve duplicate/alternate ward and bed catalogues; preserve attendance-to-bed episode history. |
| Legacy admission/IPD information | `Admission`, `Attendance`, `WardChargeRecord` | `Admission.attendanceId` is unique and required. Do not create an admission merely because an attendance has an IPD code; confirm actual admission/discharge evidence. |
| Lab/scan service history and results | `LabTest`, `LabTestTemplate`, `Scan`, `ScanTemplate` | Target test/scan records require valid templates and creator users. Map historical result codes/templates before inserting results. |
| `inventory`, batch and product tables | `StockItem`, `StockBatch`, `StockItemDepartmentBalance`, `StockTransaction` | Map product/package to an existing stock item; preserve batch, warehouse/location and movement direction. Reconstruct balances from validated opening balance plus ledger movements. |
| Supplier invoice and item tables | `Supplier`, `Invoice`, `InvoiceItem`, `StockTransaction` | Confirm source invoice semantics and receiving location. Target invoice items require a stock item and cannot safely be imported before product mapping. |
| Patient payment and cash posting ledgers | `Bill`, `BillLineItem`, `Payment`, `PaymentAllocation`, `Refund` | Reconstruct original bill/payment/reversal events. Keep historical payments unallocated if source line allocation is not explicit; do not invent allocations. |
| NHIS claim header and line tables | `InsuranceClaim`, `InsuranceClaimItem`, `ClaimBatch`, claim tracking models | Preserve original claim identifiers, period, status, diagnosis, drug, investigation and procedure lines. Do not regenerate or resubmit old claims as new submissions. |
| MCH schema records | `AntenatalBooking`, `ANCVisit`, `DeliveryRecord`, `PostnatalRecord`, `ImmunizationRecord`, `FamilyPlanningService`, `HIVTestingRecord` | Import only actual clinical record tables after confirming parent patient/attendance keys; do not import lookup tables as patient records. |

### Mandatory target-side decisions

1. **Migration operator identity:** Several target relations require a valid Veridian `User` (for example attendance creator, diagnosis creator, lab/scan creator and service performer). Create or designate a dedicated, auditable migration operator and use it only where the source actor cannot be mapped to an existing user. Preserve the original source username/ID in migration provenance; never silently attribute old work to a current clinician.
2. **Patient identity:** The legacy patient folder number should be the first candidate for `Patient.folderNumber`, subject to duplicate, blank and uniqueness profiling. Preserve legacy patient ID independently. If a row cannot satisfy required target fields, quarantine it with a reason rather than fabricate values.
3. **Attendance classification:** Map legacy OPD/IPD, attendance type, payment mode and outcome values through explicit lookup tables. Unknown codes must be rejected or held for review, not defaulted to a plausible clinical value.
4. **Clinical history:** Target models are more structured than some legacy narrative fields. Preserve source text and timestamps in compatible fields or an auditable legacy-history record; do not discard data that has no direct target field.
5. **Financial history:** Target `Payment` belongs to a `Bill`; target allocations belong to bill lines. If source cash postings cannot be tied unambiguously to a bill/line, preserve them in a dedicated historical ledger/staging model rather than fabricating bill allocations.
6. **Operational state:** Historical closed attendances should not be imported as currently active queues or active admissions. Derive final workflow state from documented source status/outcome/discharge evidence and keep historical timestamps.

## HospitalBooks diagnosis matching policy (name-first)

The diagnosis cutover phase resolves an existing Veridian diagnosis by normalized diagnosis name first and uses the Veridian ICD-10 code for the imported attendance diagnosis. A different or invalid HospitalBooks ICD-10 code does not override a name match. ICD-10 code-only matches are not accepted.

A small, explicit clinical-alias list handles known wording variants without enabling fuzzy synonym matching:
- `normal malaria`, `malaria`, and `uncomplicated malaria` → Veridian `B54` (Malaria, unspecified).
- `severe malaria`, `complicated malaria`, and `severe complicated malaria` → Veridian `B50.8` (Other severe and complicated falciparum malaria).

Ordinary/uncomplicated malaria must never map to the severe/complicated category. Cerebral malaria (`B50.0`) remains separate and is not included in the generic severe/complicated alias group. Other malaria variants are not inferred from a shared word or code; they require an explicit catalogue mapping.

If more than one Veridian diagnosis has the same normalized exact name, the source entry remains unresolved. If no exact name or approved alias exists, it is held for catalogue review: the importer does not create an uncurated diagnosis using an unverified HospitalBooks code. The dry-run report lists name/alias matches and unresolved entries. Existing source names and codes remain available as migration evidence.

This policy is enforced by `diagnosisMapper.ts` and its tests. The diagnoses phase remains part of `legacy:cutover-all`; the phase must be previewed before any apply. No database write is performed by the diagnosis catalogue audit.

