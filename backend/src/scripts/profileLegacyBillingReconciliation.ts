import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sql from 'mssql';

/**
 * READ-ONLY. Tests the billing assumptions in
 * docs/legacy/hospitalbooks-discovery/BILLING_LOGIC.md using aggregate counts and sums only.
 * No patient names, identifiers or row contents are exported.
 * Output: backend/tmp/legacy-billing-reconciliation-<stamp>.md (+ .json), git-ignored.
 */

const FULL_BILL_CHECK = process.argv.includes('--full');

type Check = { id: string; title: string; sql: string; note?: string };

const CHECKS: Check[] = [
  {
    id: 'attendance_by_status',
    title: 'Attendances by status, OPD/IPD and billing module',
    sql: `SELECT s.Description AS status, s.Has_Value AS has_value, s.Allow_Update AS allow_update,
            a.OPD_IPD_ID AS opd_ipd_id, a.Billing_Module_ID AS billing_module_id, COUNT(*) AS attendances
          FROM Attendance a JOIN Attendance_Status s ON s.Status_ID = a.Status_ID
          GROUP BY s.Description, s.Has_Value, s.Allow_Update, a.OPD_IPD_ID, a.Billing_Module_ID
          ORDER BY COUNT(*) DESC`,
  },
  {
    id: 'lookup_billing_modules',
    title: 'Lookup: billing modules',
    sql: `SELECT Billing_Module_ID AS id, Name AS name, Charge_Principal AS charge_principal, Mature_Days AS mature_days FROM Billing_Modules ORDER BY Billing_Module_ID`,
  },
  {
    id: 'lookup_payment_modes',
    title: 'Lookup: payment modes',
    sql: `SELECT Payment_Mode_ID AS id, Description AS description, Shortname AS shortname, Billing_Module_ID AS billing_module_id,
            OPD_Tariff_Code_ID AS opd_tariff, IPD_Tariff_Code_ID AS ipd_tariff, Accreditor_ID AS accreditor_id, Active AS active
          FROM Payment_Modes ORDER BY Payment_Mode_ID`,
  },
  {
    id: 'lookup_status_outcome_types',
    title: 'Lookup: attendance statuses, outcomes and types',
    sql: `SELECT 'status' AS kind, Status_ID AS id, Description AS description FROM Attendance_Status
          UNION ALL SELECT 'outcome', Outcome_ID, Description FROM Outcome
          UNION ALL SELECT 'type', Attendance_Type_ID, Description FROM Attendance_Types
          UNION ALL SELECT 'opd_ipd', OPD_IPD_ID, Description FROM OPD_IPD`,
  },
  {
    id: 'cards_by_mode',
    title: 'Patient cards by payment mode (auto-created CASH cards vs real cards)',
    sql: `SELECT c.Payment_Mode_ID AS payment_mode_id, m.Description AS payment_mode,
            COUNT(*) AS cards,
            SUM(CASE WHEN c.Card_No LIKE '%CASH%' THEN 1 ELSE 0 END) AS cash_pattern_cards,
            SUM(CASE WHEN c.End_Dt > DATEADD(year, 50, GETDATE()) THEN 1 ELSE 0 END) AS expiry_over_50_years
          FROM Patient_Cards c LEFT JOIN Payment_Modes m ON m.Payment_Mode_ID = c.Payment_Mode_ID
          GROUP BY c.Payment_Mode_ID, m.Description ORDER BY COUNT(*) DESC`,
  },
  {
    id: 'ledger_vs_account',
    title: 'Patient balance: PatientAccountTable.Balance vs sum(Credit) - sum(Debit) in CashPostingTable',
    sql: `WITH l AS (SELECT PatientID, SUM(Credit) - SUM(Debit) AS ledger FROM CashPostingTable GROUP BY PatientID)
          SELECT COUNT(*) AS patients_compared,
            SUM(CASE WHEN ABS(ISNULL(p.Balance,0) - ISNULL(l.ledger,0)) > 0.01 THEN 1 ELSE 0 END) AS mismatched,
            SUM(CASE WHEN ISNULL(p.Balance,0) - ISNULL(l.ledger,0) > 0.01 THEN 1 ELSE 0 END) AS account_higher,
            SUM(CASE WHEN ISNULL(p.Balance,0) - ISNULL(l.ledger,0) < -0.01 THEN 1 ELSE 0 END) AS account_lower,
            CAST(SUM(ABS(ISNULL(p.Balance,0) - ISNULL(l.ledger,0))) AS decimal(20,2)) AS total_abs_difference,
            CAST(SUM(ISNULL(p.Balance,0)) AS decimal(20,2)) AS sum_account_balance,
            CAST(SUM(ISNULL(l.ledger,0)) AS decimal(20,2)) AS sum_ledger
          FROM PatientAccountTable p LEFT JOIN l ON l.PatientID = p.PatientID`,
  },
  {
    id: 'patients_balance_vs_account',
    title: 'Patients.Balance (old copy) vs PatientAccountTable.Balance',
    sql: `SELECT COUNT(*) AS patients_compared,
            SUM(CASE WHEN ABS(ISNULL(pt.Balance,0) - ISNULL(a.Balance,0)) > 0.01 THEN 1 ELSE 0 END) AS mismatched,
            SUM(CASE WHEN ABS(ISNULL(pt.Balance2,0) - ISNULL(a.Balance,0)) > 0.01 THEN 1 ELSE 0 END) AS mismatched_balance2
          FROM Patients pt LEFT JOIN PatientAccountTable a ON a.PatientID = pt.Patient_ID`,
  },
  {
    id: 'balance_distribution',
    title: 'Patient account balances: credit, owing, zero',
    sql: `SELECT SUM(CASE WHEN Balance > 0 THEN 1 ELSE 0 END) AS in_credit,
            SUM(CASE WHEN Balance < 0 THEN 1 ELSE 0 END) AS owing,
            SUM(CASE WHEN Balance = 0 OR Balance IS NULL THEN 1 ELSE 0 END) AS zero,
            CAST(SUM(CASE WHEN Balance > 0 THEN Balance ELSE 0 END) AS decimal(20,2)) AS total_credit,
            CAST(SUM(CASE WHEN Balance < 0 THEN Balance ELSE 0 END) AS decimal(20,2)) AS total_owing
          FROM PatientAccountTable`,
  },
  {
    id: 'bill_vs_stored_patient_amount',
    title: 'Computed patient bill (fn_patient_bill) vs stored Attendance.Amt_Patient, status has_value = 1',
    note: FULL_BILL_CHECK
      ? 'Full run: calls the legacy function for every valued attendance (can take over an hour).'
      : 'Sample of the 2,000 most recent valued attendances. Add --full to check all (can take over an hour).',
    sql: `WITH x AS (
            SELECT ${FULL_BILL_CHECK ? '' : 'TOP (2000)'} a.Attendance_ID, ISNULL(a.Amt_Patient,0) AS stored, dbo.fn_patient_bill(a.Attendance_ID) AS computed
            FROM Attendance a JOIN Attendance_Status s ON s.Status_ID = a.Status_ID WHERE s.Has_Value = 1
            ${FULL_BILL_CHECK ? '' : 'ORDER BY a.Attendance_ID DESC'})
          SELECT COUNT(*) AS attendances_compared,
            SUM(CASE WHEN ABS(stored - computed) > 0.01 THEN 1 ELSE 0 END) AS mismatched,
            CAST(SUM(ABS(stored - computed)) AS decimal(20,2)) AS total_abs_difference,
            CAST(SUM(stored) AS decimal(20,2)) AS sum_stored, CAST(SUM(computed) AS decimal(20,2)) AS sum_computed
          FROM x`,
  },
  {
    id: 'service_payer_split',
    title: 'Attendance_Service lines by payer and charge-principal flag',
    sql: `SELECT ISNULL(s.payer,'(null)') AS payer, a.Charge_Principal AS charge_principal,
            COUNT(*) AS lines, CAST(SUM(s.Amt) AS decimal(20,2)) AS total_amt,
            SUM(CASE WHEN s.Amt IS NULL THEN 1 ELSE 0 END) AS null_amt,
            SUM(CASE WHEN s.Unit_Amt IS NULL THEN 1 ELSE 0 END) AS null_unit_amt
          FROM Attendance_Service s JOIN Attendance a ON a.Attendance_ID = s.Attendance_ID
          GROUP BY s.payer, a.Charge_Principal ORDER BY COUNT(*) DESC`,
  },
  {
    id: 'orphans',
    title: 'Orphans and missing links',
    sql: `SELECT
            (SELECT COUNT(*) FROM Attendance a WHERE NOT EXISTS (SELECT 1 FROM Patients p WHERE p.Patient_ID = a.Patient_ID)) AS attendance_without_patient,
            (SELECT COUNT(*) FROM Attendance a WHERE NOT EXISTS (SELECT 1 FROM Patient_Cards c WHERE c.Card_ID = a.Card_ID)) AS attendance_without_card,
            (SELECT COUNT(*) FROM Attendance_Service s WHERE NOT EXISTS (SELECT 1 FROM Attendance a WHERE a.Attendance_ID = s.Attendance_ID)) AS service_without_attendance,
            (SELECT COUNT(*) FROM Attendance_Service s WHERE NOT EXISTS (SELECT 1 FROM Service_List l WHERE l.Service_ID = s.Service_ID)) AS service_without_catalogue,
            (SELECT COUNT(*) FROM attendance_product_requests r WHERE NOT EXISTS (SELECT 1 FROM Attendance a WHERE a.Attendance_ID = r.attendance_id)) AS prescription_without_attendance,
            (SELECT COUNT(*) FROM CashPostingTable c WHERE c.PatientID IS NULL) AS posting_without_patient,
            (SELECT COUNT(*) FROM CashPostingTable c WHERE c.AttendanceID IS NOT NULL AND NOT EXISTS (SELECT 1 FROM Attendance a WHERE a.Attendance_ID = c.AttendanceID)) AS posting_with_missing_attendance,
            (SELECT COUNT(*) FROM Attendance a WHERE a.Accreditor_ID IS NULL AND a.Billing_Module_ID <> 1) AS non_cash_without_accreditor`,
  },
  {
    id: 'implausible_dates',
    title: 'Implausible dates (before 2020-09-01 or after today)',
    sql: `SELECT
            (SELECT COUNT(*) FROM Attendance WHERE Start_Dt < '2020-09-01' OR Start_Dt > CONVERT(date, GETDATE())) AS attendance_start,
            (SELECT COUNT(*) FROM Attendance_Service WHERE Service_Dt < '2020-09-01' OR Service_Dt > CONVERT(date, GETDATE())) AS service_dt,
            (SELECT COUNT(*) FROM Attendance_Diagnosis WHERE Diagnosis_Dt < '2020-09-01' OR Diagnosis_Dt > CONVERT(date, GETDATE())) AS diagnosis_dt,
            (SELECT COUNT(*) FROM attendance_product_requests WHERE request_date < '2020-09-01' OR request_date > CONVERT(date, GETDATE())) AS prescription_dt,
            (SELECT COUNT(*) FROM CashPostingTable WHERE PostingDate < '2020-09-01' OR PostingDate > CONVERT(date, GETDATE())) AS cash_posting_dt,
            (SELECT COUNT(*) FROM attendance_nurse_notes WHERE note_dt < '2020-09-01' OR note_dt > GETDATE()) AS nurse_note_dt,
            (SELECT COUNT(*) FROM attendance_drug_admin WHERE admin_dt < '2020-09-01' OR admin_dt > GETDATE()) AS drug_admin_dt`,
  },
  {
    id: 'folder_duplicates',
    title: 'Duplicate folder numbers and placeholder phone numbers',
    sql: `SELECT
            (SELECT COUNT(*) FROM (SELECT Folder_No FROM Patients GROUP BY Folder_No HAVING COUNT(*) > 1) d) AS duplicated_folder_numbers,
            (SELECT COUNT(*) FROM Patients WHERE Folder_No IS NULL OR LTRIM(RTRIM(Folder_No)) = '') AS blank_folder_numbers,
            (SELECT COUNT(*) FROM Patients WHERE Mobile_No = '0240000000') AS placeholder_mobile,
            (SELECT COUNT(*) FROM Patients WHERE Birth_Dt IS NULL) AS missing_birth_date,
            (SELECT COUNT(*) FROM Patients WHERE Birth_Dt > GETDATE() OR Birth_Dt < '1900-01-01') AS implausible_birth_date,
            (SELECT COUNT(*) FROM Patients WHERE Gender_ID IS NULL OR Gender_ID NOT IN ('M','F')) AS unusual_gender`,
  },
  {
    id: 'nhis_cards',
    title: 'NHIS cards: duplicates and attendances using them',
    sql: `SELECT COUNT(*) AS nhis_cards,
            COUNT(DISTINCT Card_No) AS distinct_card_numbers,
            COUNT(DISTINCT Patient_ID) AS patients_with_nhis,
            SUM(CASE WHEN End_Dt < CONVERT(date, GETDATE()) THEN 1 ELSE 0 END) AS expired
          FROM Patient_Cards WHERE Payment_Mode_ID = 2`,
  },
];

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function toMarkdownTable(rows: Array<Record<string, unknown>>): string {
  if (!rows.length) return '_no rows_';
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => String(v ?? '').replace(/\|/g, '\\|');
  return [
    `| ${cols.join(' | ')} |`,
    `| ${cols.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${cols.map((c) => esc(r[c])).join(' | ')} |`),
  ].join('\n');
}

async function main() {
  const database = required('LEGACY_SQLSERVER_DATABASE');
  const server = required('LEGACY_SQLSERVER_SERVER');
  const pool = await sql.connect({
    server,
    port: Number(process.env.LEGACY_SQLSERVER_PORT || 1433),
    user: required('LEGACY_SQLSERVER_USER'),
    password: required('LEGACY_SQLSERVER_PASSWORD'),
    database,
    options: {
      encrypt: (process.env.LEGACY_SQLSERVER_ENCRYPT || 'false').toLowerCase() === 'true',
      trustServerCertificate: (process.env.LEGACY_SQLSERVER_TRUST_CERT || 'true').toLowerCase() === 'true',
    },
    connectionTimeout: 30000,
    requestTimeout: 600000,
  });

  try {
    console.log(`READ-ONLY LEGACY BILLING RECONCILIATION: ${server}/${database}`);
    console.log('Aggregate counts and sums only. No patient-level rows are exported.');
    const results: Array<{ id: string; title: string; note?: string; rows?: Array<Record<string, unknown>>; error?: string }> = [];
    for (const check of CHECKS) {
      process.stdout.write(`Running ${check.id} ... `);
      try {
        const res = await pool.request().query<any>(check.sql);
        results.push({ id: check.id, title: check.title, note: check.note, rows: res.recordset as Array<Record<string, unknown>> });
        console.log('ok');
      } catch (error) {
        const message = (error as Error).message.replace(/\s+/g, ' ');
        results.push({ id: check.id, title: check.title, note: check.note, error: message });
        console.log(`failed: ${message}`);
      }
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outDir = path.resolve(process.cwd(), 'tmp');
    await mkdir(outDir, { recursive: true });
    const lines = [`# Legacy billing reconciliation`, '', `Source: ${server}/${database}`, `Generated: ${new Date().toISOString()}`, ''];
    for (const r of results) {
      lines.push(`## ${r.title}`, '');
      if (r.note) lines.push(`_${r.note}_`, '');
      lines.push(r.error ? `**Failed:** ${r.error}` : toMarkdownTable(r.rows ?? []), '');
    }
    const mdPath = path.join(outDir, `legacy-billing-reconciliation-${stamp}.md`);
    const jsonPath = path.join(outDir, `legacy-billing-reconciliation-${stamp}.json`);
    await writeFile(mdPath, lines.join('\n'), 'utf8');
    await writeFile(jsonPath, JSON.stringify(results, null, 2), 'utf8');
    console.log(`Markdown report: ${path.relative(process.cwd(), mdPath)}`);
    console.log(`JSON report: ${path.relative(process.cwd(), jsonPath)}`);
    console.log('Done. No source or Veridian records were modified.');
  } finally {
    await pool.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
