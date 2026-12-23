import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sql from 'mssql';

const required = (key: string): string => {
  const value = process.env[key];
  if (!value) throw new Error('Missing required environment variable: ' + key);
  return value;
};

const jsonSafe = (value: unknown): unknown => {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonSafe(item)]));
  }
  return value;
};

type Section = {
  name: string;
  purpose: string;
  status: 'complete' | 'skipped' | 'failed';
  rows?: unknown[];
  note?: string;
};

async function main() {
  const pool = await sql.connect({
    server: required('LEGACY_SQLSERVER_SERVER'),
    port: Number(process.env.LEGACY_SQLSERVER_PORT || 1433),
    user: required('LEGACY_SQLSERVER_USER'),
    password: required('LEGACY_SQLSERVER_PASSWORD'),
    database: required('LEGACY_SQLSERVER_DATABASE'),
    options: {
      encrypt: (process.env.LEGACY_SQLSERVER_ENCRYPT || 'false').toLowerCase() === 'true',
      trustServerCertificate: (process.env.LEGACY_SQLSERVER_TRUST_CERT || 'true').toLowerCase() === 'true',
    },
    connectionTimeout: 30000,
    requestTimeout: 90000,
  });

  const sections: Section[] = [];
  const run = async (name: string, purpose: string, query: string) => {
    console.log('Checking ' + name + '...');
    try {
      const result = await pool.request().query<any>(query);
      sections.push({ name, purpose, status: 'complete', rows: jsonSafe(result.recordset) as unknown[] });
    } catch (error) {
      const note = error instanceof Error ? error.message : String(error);
      sections.push({ name, purpose, status: 'failed', note });
      console.warn('Skipped ' + name + ': ' + note);
    }
  };

  try {
    console.log('READ-ONLY LEGACY POS TRANSACTION-LINK INVESTIGATION');
    console.log('Only aggregate counts and totals are returned. No individual record values are selected.');

    await run(
      'Billing module lookup',
      'Names the legacy billing modules so pharmacy-related postings can be separated from other billing categories.',
      `SELECT Billing_Module_ID AS billingModuleId, Name AS billingModuleName,
              Mature_Days AS matureDays, Charge_Principal AS chargePrincipal
         FROM dbo.Billing_Modules
        ORDER BY Billing_Module_ID;`,
    );

    await run(
      'Cash posting summary by billing module',
      'Profiles the cash posting ledger by billing module, including receipt-key coverage and aggregate financial fields.',
      `SELECT c.BillingModuleID AS billingModuleId,
              ISNULL(b.Name, N'<unknown>') AS billingModuleName,
              COUNT_BIG(*) AS postingRows,
              COUNT_BIG(DISTINCT c.CashPostingID) AS distinctPostingIds,
              COUNT_BIG(DISTINCT c.AttendanceID) AS distinctAttendanceLinks,
              COUNT_BIG(DISTINCT NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(50), c.ReceiptID))), N'')) AS distinctReceiptKeys,
              SUM(CASE WHEN c.ReceiptID IS NULL THEN 1 ELSE 0 END) AS blankReceiptRows,
              SUM(CONVERT(decimal(38, 4), c.AmountCharged)) AS sumAmountCharged,
              SUM(CONVERT(decimal(38, 4), c.AmountPaid)) AS sumAmountPaid,
              SUM(CONVERT(decimal(38, 4), c.AmountDue)) AS sumAmountDue,
              SUM(CONVERT(decimal(38, 4), c.RefundDue)) AS sumRefundDue,
              MIN(c.PostingDate) AS firstPostingDate,
              MAX(c.PostingDate) AS lastPostingDate
         FROM dbo.CashPostingTable c
         LEFT JOIN dbo.Billing_Modules b ON b.Billing_Module_ID = c.BillingModuleID
        GROUP BY c.BillingModuleID, b.Name
        ORDER BY c.BillingModuleID;`,
    );

    await run(
      'Cash session summary by posting type',
      'Shows receipt/session coverage and posting state without exposing receipt numbers or session identifiers.',
      `SELECT s.PostingTypeID AS postingTypeId,
              ISNULL(t.Description, N'<unknown>') AS postingType,
              s.Posted AS posted,
              COUNT_BIG(*) AS sessionRows,
              COUNT_BIG(DISTINCT s.SessionID) AS distinctSessions,
              COUNT_BIG(DISTINCT NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(50), s.ReceiptID))), N'')) AS distinctReceiptKeys,
              SUM(CASE WHEN s.ReceiptID IS NULL THEN 1 ELSE 0 END) AS blankReceiptRows,
              SUM(CONVERT(decimal(38, 4), s.TotalAmountDue)) AS sumAmountDue,
              SUM(CONVERT(decimal(38, 4), s.TotalAmountPaid)) AS sumAmountPaid,
              SUM(CONVERT(decimal(38, 4), s.TotalRefundDue)) AS sumRefundDue,
              SUM(CONVERT(decimal(38, 4), s.TotalRefundPaid)) AS sumRefundPaid,
              SUM(CONVERT(decimal(38, 4), s.TotalBalance)) AS sumBalance,
              MIN(s.PostingDate) AS firstPostingDate,
              MAX(s.PostingDate) AS lastPostingDate
         FROM dbo.CashPostingSessionTable s
         LEFT JOIN dbo.CashPostingTypeTable t ON t.PostingTypeID = s.PostingTypeID
        GROUP BY s.PostingTypeID, t.Description, s.Posted
        ORDER BY s.PostingTypeID, s.Posted;`,
    );

    await run(
      'Session item to cash posting reconciliation',
      'Tests the declared SessionItem-to-Session and SessionItem-to-CashPosting links. Reports counts and aggregate amounts by cash billing module.',
      `SELECT c.BillingModuleID AS billingModuleId,
              ISNULL(b.Name, N'<unknown>') AS billingModuleName,
              COUNT_BIG(*) AS sessionItemRows,
              COUNT_BIG(DISTINCT i.SessionID) AS distinctSessions,
              COUNT_BIG(DISTINCT i.CashPostingID) AS distinctCashPostingIds,
              SUM(CONVERT(decimal(38, 4), i.AmountDue)) AS sumItemAmountDue,
              SUM(CONVERT(decimal(38, 4), i.AmountPaid)) AS sumItemAmountPaid,
              SUM(CONVERT(decimal(38, 4), i.RefundDue)) AS sumItemRefundDue,
              SUM(CONVERT(decimal(38, 4), i.RefundPaid)) AS sumItemRefundPaid,
              SUM(CONVERT(decimal(38, 4), i.Balance)) AS sumItemBalance,
              SUM(CASE WHEN c.CashPostingID IS NULL THEN 1 ELSE 0 END) AS itemsWithoutCashPosting,
              SUM(CASE WHEN s.SessionID IS NULL THEN 1 ELSE 0 END) AS itemsWithoutSession
         FROM dbo.CashPostingSessionItemTable i
         LEFT JOIN dbo.CashPostingTable c ON c.CashPostingID = i.CashPostingID
         LEFT JOIN dbo.Billing_Modules b ON b.Billing_Module_ID = c.BillingModuleID
         LEFT JOIN dbo.CashPostingSessionTable s ON s.SessionID = i.SessionID
        GROUP BY c.BillingModuleID, b.Name
        ORDER BY c.BillingModuleID;`,
    );

    await run(
      'Inventory movement to cash posting reconciliation',
      'Tests inventory.CashPostingID against CashPostingTable and profiles movement quantity/value by billing module, effect and transaction type. It does not assume every movement is a sale.',
      `SELECT c.BillingModuleID AS billingModuleId,
              ISNULL(b.Name, N'<unknown>') AS billingModuleName,
              i.effect AS inventoryEffect,
              i.tran_type_id AS transactionTypeId,
              COUNT_BIG(*) AS inventoryRows,
              COUNT_BIG(DISTINCT i.CashPostingID) AS distinctCashPostingIds,
              SUM(CONVERT(decimal(38, 4), i.qty)) AS sumQuantity,
              SUM(CONVERT(decimal(38, 4), i.amt)) AS sumInventoryAmount,
              SUM(CASE WHEN c.CashPostingID IS NULL THEN 1 ELSE 0 END) AS movementsWithoutCashPosting,
              MIN(i.create_date) AS firstCreatedAt,
              MAX(i.create_date) AS lastCreatedAt
         FROM dbo.inventory i
         LEFT JOIN dbo.CashPostingTable c ON c.CashPostingID = i.CashPostingID
         LEFT JOIN dbo.Billing_Modules b ON b.Billing_Module_ID = c.BillingModuleID
        GROUP BY c.BillingModuleID, b.Name, i.effect, i.tran_type_id
        ORDER BY c.BillingModuleID, i.effect, i.tran_type_id;`,
    );

    await run(
      'Payment history to session reconciliation',
      'Tests the declared Patient_Pmt_History.SessionID link to CashPostingSessionTable using aggregate coverage only.',
      `SELECT COUNT_BIG(*) AS paymentHistoryRows,
              COUNT_BIG(DISTINCT p.Receipt_ID) AS distinctPaymentReceiptIds,
              COUNT_BIG(DISTINCT p.SessionID) AS distinctSessionIds,
              SUM(CASE WHEN s.SessionID IS NOT NULL THEN 1 ELSE 0 END) AS rowsWithMatchingSession,
              SUM(CASE WHEN s.SessionID IS NULL THEN 1 ELSE 0 END) AS rowsWithoutMatchingSession,
              SUM(CASE WHEN p.SessionID IS NULL THEN 1 ELSE 0 END) AS rowsWithoutSessionId,
              MIN(s.PostingDate) AS firstMatchedSessionDate,
              MAX(s.PostingDate) AS lastMatchedSessionDate
         FROM dbo.Patient_Pmt_History p
         LEFT JOIN dbo.CashPostingSessionTable s ON s.SessionID = p.SessionID;`,
    );

    await run(
      'Payment detail to cash posting reconciliation',
      'Tests patient payment detail links to the payment header and cash posting ledger. No patient or receipt values are returned.',
      `SELECT COUNT_BIG(*) AS paymentDetailRows,
              COUNT_BIG(DISTINCT d.CashPostingID) AS distinctCashPostingIds,
              COUNT_BIG(DISTINCT d.receipt_id) AS distinctReceiptIds,
              SUM(CASE WHEN c.CashPostingID IS NOT NULL THEN 1 ELSE 0 END) AS rowsWithMatchingCashPosting,
              SUM(CASE WHEN c.CashPostingID IS NULL THEN 1 ELSE 0 END) AS rowsWithoutMatchingCashPosting,
              SUM(CASE WHEN p.Receipt_ID IS NOT NULL THEN 1 ELSE 0 END) AS rowsWithMatchingPaymentHeader,
              SUM(CASE WHEN p.Receipt_ID IS NULL THEN 1 ELSE 0 END) AS rowsWithoutMatchingPaymentHeader
         FROM dbo.patient_pmt_history_details d
         LEFT JOIN dbo.CashPostingTable c ON c.CashPostingID = d.CashPostingID
         LEFT JOIN dbo.Patient_Pmt_History p ON p.Receipt_ID = d.receipt_id;`,
    );

    await run(
      'Attendance service to cash posting comparison',
      'Separates service billing links from inventory-linked pharmacy postings; this is a comparison only, not a POS classification.',
      `SELECT c.BillingModuleID AS billingModuleId,
              ISNULL(b.Name, N'<unknown>') AS billingModuleName,
              COUNT_BIG(*) AS attendanceServiceRows,
              COUNT_BIG(DISTINCT a.Attendance_Service_ID) AS distinctServiceRows,
              COUNT_BIG(DISTINCT a.CashPostingID) AS distinctCashPostingIds,
              SUM(CASE WHEN c.CashPostingID IS NOT NULL THEN 1 ELSE 0 END) AS rowsWithCashPosting,
              SUM(CASE WHEN c.CashPostingID IS NULL THEN 1 ELSE 0 END) AS rowsWithoutCashPosting,
              SUM(CONVERT(decimal(38, 4), a.Amt)) AS sumServiceAmount
         FROM dbo.Attendance_Service a
         LEFT JOIN dbo.CashPostingTable c ON c.CashPostingID = a.CashPostingID
         LEFT JOIN dbo.Billing_Modules b ON b.Billing_Module_ID = c.BillingModuleID
        GROUP BY c.BillingModuleID, b.Name
        ORDER BY c.BillingModuleID;`,
    );

    await run(
      'Deleted cash posting summary',
      'Profiles the separate deleted-posting table to flag possible voids or reversals for later reconciliation.',
      `SELECT COUNT_BIG(*) AS deletedPostingRows,
              COUNT_BIG(DISTINCT CashPostingID) AS distinctDeletedPostingIds,
              COUNT_BIG(DISTINCT ReceiptID) AS distinctReceiptIds,
              SUM(CONVERT(decimal(38, 4), AmountCharged)) AS sumAmountCharged,
              SUM(CONVERT(decimal(38, 4), AmountPaid)) AS sumAmountPaid,
              SUM(CONVERT(decimal(38, 4), AmountDue)) AS sumAmountDue,
              MIN(PostingDate) AS firstPostingDate,
              MAX(PostingDate) AS lastPostingDate
         FROM dbo.CashPostingDelete;`,
    );

    await run(
      'Current versus copied cash posting overlap',
      'Checks identifier overlap between CashPostingTable and CashPostingTableCopy using counts only; the copy is not assumed to be a duplicate or authoritative ledger.',
      `SELECT
          (SELECT COUNT_BIG(*) FROM dbo.CashPostingTable) AS currentPostingRows,
          (SELECT COUNT_BIG(*) FROM dbo.CashPostingTableCopy) AS copiedPostingRows,
          (SELECT COUNT_BIG(*) FROM dbo.CashPostingTable c
            INNER JOIN dbo.CashPostingTableCopy x ON x.CashPostingID = c.CashPostingID) AS matchingPostingIds,
          (SELECT COUNT_BIG(*) FROM dbo.CashPostingTable c
            LEFT JOIN dbo.CashPostingTableCopy x ON x.CashPostingID = c.CashPostingID
           WHERE x.CashPostingID IS NULL) AS currentIdsNotInCopy,
          (SELECT COUNT_BIG(*) FROM dbo.CashPostingTableCopy x
            LEFT JOIN dbo.CashPostingTable c ON c.CashPostingID = x.CashPostingID
           WHERE c.CashPostingID IS NULL) AS copiedIdsNotInCurrent;`,
    );

    await run(
      'Inventory and transaction detail link coverage',
      'Compares transaction-log and detail-log key coverage between inventory and the high-volume transaction detail table, without selecting any key values.',
      `SELECT
          (SELECT COUNT_BIG(*) FROM dbo.inventory) AS inventoryRows,
          (SELECT COUNT_BIG(*) FROM dbo.Item_Tran_Details_2) AS transactionDetailRows,
          (SELECT COUNT_BIG(*) FROM dbo.inventory i
            INNER JOIN dbo.Item_Tran_Details_2 d ON d.Tran_Log_ID = i.tran_log_id) AS rowsMatchingByTransactionLog,
          (SELECT COUNT_BIG(*) FROM dbo.inventory i
            INNER JOIN dbo.Item_Tran_Details_2 d ON d.Detail_Log_ID = i.detail_log_id) AS rowsMatchingByDetailLog,
          (SELECT COUNT_BIG(*) FROM dbo.inventory i
            LEFT JOIN dbo.Item_Tran_Details_2 d ON d.Tran_Log_ID = i.tran_log_id
           WHERE d.Tran_Log_ID IS NULL) AS inventoryRowsWithoutDetailTransactionLog,
          (SELECT COUNT_BIG(*) FROM dbo.inventory i
            LEFT JOIN dbo.Item_Tran_Details_2 d ON d.Detail_Log_ID = i.detail_log_id
           WHERE d.Detail_Log_ID IS NULL) AS inventoryRowsWithoutDetailLog;`,
    );

    const report = {
      generatedAt: new Date().toISOString(),
      source: required('LEGACY_SQLSERVER_SERVER') + '/' + required('LEGACY_SQLSERVER_DATABASE'),
      mode: 'read-only aggregate POS transaction-link investigation',
      privacy: 'No patient identifiers, patient names, medicine names, receipt numbers, payment references, transaction IDs, or individual transaction values are selected or exported.',
      safety: [
        'All queries are SELECT statements and return aggregate counts, grouped classification codes/names, date boundaries and aggregate sums only.',
        'No patient identity matching or individual transaction extraction is performed.',
        'No source or Veridian operational records are modified.',
        'A billing module or cash posting alone does not prove a standalone POS sale.',
        'Inventory movements may include receipts, issues, transfers, adjustments, returns or dispensing; effect and transaction type must be interpreted before classifying sales.',
        'Aggregate financial sums may include voids, reversals, repeated line amounts or non-sales postings and are not certified sales totals.',
        'CashPostingTableCopy is treated as a comparison source only, not as authoritative history.',
      ],
      sections,
    };

    const outputDir = path.resolve(process.cwd(), 'tmp');
    await mkdir(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const jsonPath = path.join(outputDir, 'legacy-pos-transaction-links-' + stamp + '.json');
    const mdPath = path.join(outputDir, 'legacy-pos-transaction-links-' + stamp + '.md');
    await writeFile(jsonPath, JSON.stringify(report, null, 2), 'utf8');

    const lines = [
      '# Legacy POS transaction-link investigation', '',
      '- Source: ' + report.source,
      '- Generated: ' + report.generatedAt,
      '- Mode: read-only aggregate investigation',
      '- Privacy: no individual patient, medicine, receipt, payment or transaction values exported.',
      '',
      '## Aggregate findings', '',
      ...sections.flatMap(section => [
        '### ' + section.name,
        '- Purpose: ' + section.purpose,
        '- Status: ' + section.status,
        ...(section.note ? ['- Note: ' + section.note] : []),
        ...(section.rows ? ['- Aggregate rows:', '```json', JSON.stringify(section.rows, null, 2), '```'] : []),
        '',
      ]),
      '## Interpretation limits', '',
      ...report.safety.map(item => '- ' + item),
      '',
    ];
    await writeFile(mdPath, lines.join('\n'), 'utf8');

    console.log('LEGACY POS TRANSACTION-LINK INVESTIGATION COMPLETE');
    console.log('Sections complete: ' + sections.filter(section => section.status === 'complete').length + '/' + sections.length);
    console.log('Sections failed/skipped: ' + sections.filter(section => section.status !== 'complete').length);
    console.log('Markdown report: ' + path.relative(process.cwd(), mdPath));
    console.log('JSON report: ' + path.relative(process.cwd(), jsonPath));
    console.log('READ-ONLY: no source or Veridian operational records were modified.');
  } finally {
    await pool.close();
  }
}

main().catch(error => {
  console.error('Legacy POS transaction-link investigation failed:', error);
  process.exitCode = 1;
});
