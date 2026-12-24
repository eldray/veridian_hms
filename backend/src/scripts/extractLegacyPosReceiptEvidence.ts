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
    requestTimeout: 120000,
  });

  const sections: Array<{ name: string; status: string; rowCount?: number; rows?: unknown[]; note?: string }> = [];
  const run = async (name: string, query: string) => {
    console.log('Extracting ' + name + '...');
    try {
      const result = await pool.request().query<any>(query);
      sections.push({ name, status: 'complete', rowCount: result.recordset.length, rows: jsonSafe(result.recordset) as unknown[] });
      console.log('  ' + result.recordset.length + ' rows');
    } catch (error) {
      const note = error instanceof Error ? error.message : String(error);
      sections.push({ name, status: 'failed', note });
      console.warn(name + ': ' + note);
    }
  };

  try {
    console.log('READ-ONLY LEGACY POS RECEIPT EVIDENCE EXTRACT');
    console.log('Scope: Tran_Type_ID = 9 (POS Item Purchase). No patient identity fields are selected.');

    await run('POS transaction headers', `SELECT
        l.Tran_Log_ID AS sourceTransactionId,
        l.Status_ID AS transactionStatusId,
        l.Tran_Type_ID AS transactionTypeId,
        l.WareHouse_ID AS warehouseId,
        l.Qty AS headerQuantity,
        l.Amt AS headerAmount,
        l.Create_Dt AS transactionCreatedAt,
        l.Create_By AS cashierOrCreator,
        l.Log_Detail_Table AS detailTable,
        l.Log_Detail_Table_ID AS detailTableId
      FROM dbo.Item_Tran_Log l
      WHERE l.Tran_Type_ID = 9
      ORDER BY l.Create_Dt, l.Tran_Log_ID;`);

    await run('POS sale item lines', `SELECT
        d.ID AS sourceDetailId,
        d.Tran_Log_ID AS sourceTransactionId,
        d.Detail_Log_ID AS sourceDetailLogId,
        d.Invoice_Item_ID AS sourceItemId,
        d.Qty AS quantity,
        d.Unit_Amt AS unitPrice,
        d.Discount AS lineDiscount,
        d.Gross_Amt AS grossAmount,
        d.Discount_Amt AS discountAmount,
        d.Net_Amt AS netAmount,
        d.Create_Dt AS lineCreatedAt,
        d.Create_By AS cashierOrCreator,
        d.Issue_Dt AS issueDate,
        d.usage AS usageText,
        d.Invoice_Item_Qty_Left AS quantityLeft,
        d.RequestDateTime AS requestDateTime,
        d.Payer AS payer
      FROM dbo.Item_Tran_Details_2 d
      INNER JOIN dbo.Item_Tran_Log l ON l.Tran_Log_ID = d.Tran_Log_ID
      WHERE l.Tran_Type_ID = 9
      ORDER BY d.Tran_Log_ID, d.ID;`);

    await run('POS receipt headers', `SELECT
        p.Receipt_ID AS receiptNumber,
        p.tran_log_id AS sourceTransactionId,
        p.Payment_Dt AS paymentDate,
        p.Payment_Tm AS paymentTime,
        p.Amt AS receiptAmount,
        p.Journal_ID AS paymentJournalId,
        p.Crncy_ID AS currencyId,
        p.charge_code AS chargeCode,
        p.FinancialCategoryID AS financialCategoryId,
        p.SessionID AS paymentSessionId,
        p.Create_Dt AS receiptCreatedAt,
        p.Create_By AS cashierOrCreator,
        j.Description AS paymentMethodDescription
      FROM dbo.Patient_Pmt_History p
      LEFT JOIN dbo.Payment_Journal j ON j.Journal_ID = p.Journal_ID
      INNER JOIN dbo.Item_Tran_Log l ON l.Tran_Log_ID = p.tran_log_id
      WHERE l.Tran_Type_ID = 9
      ORDER BY p.Payment_Dt, p.Payment_Tm, p.Receipt_ID;`);

    await run('Receipt payment detail lines', `WITH pos_receipts AS (
        SELECT DISTINCT p.Receipt_ID
        FROM dbo.Patient_Pmt_History p
        INNER JOIN dbo.Item_Tran_Log l ON l.Tran_Log_ID = p.tran_log_id
        WHERE l.Tran_Type_ID = 9
      )
      SELECT
        d.detail_id AS sourcePaymentDetailId,
        d.receipt_id AS receiptNumber,
        d.trans_dt AS transactionDate,
        d.description AS paymentLineDescription,
        d.amt AS paymentLineAmount,
        d.created_dt AS detailCreatedAt,
        d.created_by AS cashierOrCreator,
        d.FinancialCategoryID AS financialCategoryId,
        d.CashPostingID AS sourceCashPostingId
      FROM dbo.patient_pmt_history_details d
      INNER JOIN pos_receipts r ON r.Receipt_ID = d.receipt_id
      ORDER BY d.receipt_id, d.detail_id;`);

    await run('POS inventory and cash posting evidence', `SELECT
        i.tran_log_id AS sourceTransactionId,
        i.detail_log_id AS sourceDetailLogId,
        i.invoice_item_id AS sourceItemId,
        i.date AS inventoryTransactionDate,
        i.qty AS quantity,
        i.rate AS unitRate,
        i.amt AS inventoryAmount,
        i.effect AS stockEffect,
        i.tran_type_id AS transactionTypeId,
        i.payer AS payer,
        i.description AS itemDescription,
        i.CashPostingID AS sourceCashPostingId,
        c.PostingDate AS cashPostingDate,
        c.PostingTime AS cashPostingTime,
        c.PostingUser AS cashier,
        c.FinancialCategoryID AS financialCategoryId,
        c.Debit AS debitAmount,
        c.Credit AS creditAmount,
        c.AmountCharged AS amountCharged,
        c.AmountPaid AS amountPaid,
        c.AmountDue AS amountDue,
        c.RefundDue AS refundDue,
        c.IsWriteOff AS isWriteOff,
        c.Flag AS postingFlag
      FROM dbo.inventory i
      INNER JOIN dbo.Item_Tran_Log l ON l.Tran_Log_ID = i.tran_log_id
      LEFT JOIN dbo.CashPostingTable c ON c.CashPostingID = i.CashPostingID
      WHERE l.Tran_Type_ID = 9 AND i.tran_type_id = 9
      ORDER BY i.tran_log_id, i.detail_log_id;`);

    await run('POS payment session summaries', `SELECT
        p.Receipt_ID AS receiptNumber,
        p.SessionID AS paymentSessionId,
        s.SessionID AS matchedSessionId,
        s.ReceiptID AS sessionReceiptNumber,
        s.Posted AS sessionPosted,
        s.PostingTypeID AS postingTypeId,
        pt.Description AS postingTypeDescription,
        s.PostingDate AS sessionPostingDate,
        s.PostingTime AS sessionPostingTime,
        s.PostingUser AS cashierOrCreator,
        s.CashReceived AS cashReceived,
        s.CashChanged AS cashChanged,
        s.TotalAmountDue AS sessionTotalAmountDue,
        s.TotalAmountPaid AS sessionTotalAmountPaid,
        s.TotalRefundDue AS sessionTotalRefundDue,
        s.TotalRefundPaid AS sessionTotalRefundPaid,
        s.TotalBalance AS sessionTotalBalance
      FROM dbo.Patient_Pmt_History p
      INNER JOIN dbo.Item_Tran_Log l ON l.Tran_Log_ID = p.tran_log_id
      LEFT JOIN dbo.CashPostingSessionTable s
        ON s.SessionID = p.SessionID OR s.ReceiptID = p.Receipt_ID
      LEFT JOIN dbo.CashPostingTypeTable pt ON pt.PostingTypeID = s.PostingTypeID
      WHERE l.Tran_Type_ID = 9
      ORDER BY p.Receipt_ID, s.SessionID;`);

    await run('POS transaction status descriptions', `SELECT DISTINCT
        l.Status_ID AS transactionStatusId,
        st.Description AS transactionStatusDescription
      FROM dbo.Item_Tran_Log l
      LEFT JOIN dbo.Tran_Status st ON st.Status_ID = l.Status_ID
      WHERE l.Tran_Type_ID = 9
      ORDER BY l.Status_ID;`);

    await run('POS payment journal descriptions', `SELECT DISTINCT
        p.Journal_ID AS paymentJournalId,
        j.Description AS paymentMethodDescription,
        j.Value AS paymentJournalValue,
        j.Show_Cheque_No AS asksForChequeNumber,
        j.is_visible AS isVisible,
        j.parent_id AS parentJournalId
      FROM dbo.Patient_Pmt_History p
      INNER JOIN dbo.Item_Tran_Log l ON l.Tran_Log_ID = p.tran_log_id
      LEFT JOIN dbo.Payment_Journal j ON j.Journal_ID = p.Journal_ID
      WHERE l.Tran_Type_ID = 9
      ORDER BY p.Journal_ID;`);

    await run('POS returns table schema', `SELECT
        c.column_id AS columnOrder,
        c.name AS columnName,
        ty.name AS dataType,
        c.max_length AS maxLength,
        c.is_nullable AS isNullable
      FROM sys.tables t
      INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
      INNER JOIN sys.columns c ON c.object_id = t.object_id
      INNER JOIN sys.types ty ON ty.user_type_id = c.user_type_id
      WHERE s.name = N'dbo' AND t.name = N'Item_Returns'
      ORDER BY c.column_id;`);

    await run('POS-linked cash posting refund evidence', `WITH pos_cash_postings AS (
        SELECT DISTINCT d.CashPostingID
        FROM dbo.patient_pmt_history_details d
        INNER JOIN dbo.Patient_Pmt_History p ON p.Receipt_ID = d.receipt_id
        INNER JOIN dbo.Item_Tran_Log l ON l.Tran_Log_ID = p.tran_log_id
        WHERE l.Tran_Type_ID = 9 AND d.CashPostingID IS NOT NULL
      )
      SELECT
        c.CashPostingID AS sourceCashPostingId,
        c.PostingDate AS postingDate,
        c.PostingTime AS postingTime,
        c.PostingUser AS cashier,
        c.FinancialCategoryID AS financialCategoryId,
        c.Debit AS debitAmount,
        c.Credit AS creditAmount,
        c.AmountCharged AS amountCharged,
        c.AmountPaid AS amountPaid,
        c.AmountDue AS amountDue,
        c.RefundDue AS refundDue,
        c.IsWriteOff AS isWriteOff,
        c.Flag AS postingFlag,
        c.ReceiptID AS receiptNumber,
        c.ParentID AS parentPostingId
      FROM dbo.CashPostingTable c
      INNER JOIN pos_cash_postings p ON p.CashPostingID = c.CashPostingID
      ORDER BY c.PostingDate, c.CashPostingID;`);

    await run('Transaction type status and payment journal lookup schemas', `SELECT
        s.name AS schemaName, t.name AS tableName, c.column_id AS columnOrder,
        c.name AS columnName, ty.name AS dataType
      FROM sys.tables t
      INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
      INNER JOIN sys.columns c ON c.object_id = t.object_id
      INNER JOIN sys.types ty ON ty.user_type_id = c.user_type_id
      WHERE s.name = N'dbo'
        AND (t.name IN (N'Tran_Types', N'Journal', N'Journals', N'Payment_Journal',
          N'CashPostingTypeTable', N'CashPostingSessionTable', N'CashPostingSessionItemTable')
          OR c.name IN (N'Journal_ID', N'PostingTypeID', N'Status_ID'))
      ORDER BY t.name, c.column_id;`);

    const report = {
      generatedAt: new Date().toISOString(),
      source: required('LEGACY_SQLSERVER_SERVER') + '/' + required('LEGACY_SQLSERVER_DATABASE'),
      mode: 'read-only row-level POS receipt and sale evidence extract',
      scope: 'POS Item Purchase transactions (Tran_Type_ID = 9) and receipt headers linked by Patient_Pmt_History.tran_log_id',
      privacy: 'Patient names, patient IDs, attendance IDs, card IDs and other patient identity fields are deliberately excluded. Product descriptions and transaction-level receipt evidence are included for administrator review.',
      safety: [
        'All source queries are SELECT statements.',
        'No source or Veridian operational records are modified.',
        'Only POS Item Purchase transaction headers and their linked sale/payment evidence are extracted.',
        'Source identifiers are retained only to support reconciliation and traceability.',
        'Cashier/creator fields are included where available.',
        'Amounts are source evidence and have not been certified or altered.',
        'No product catalogue mapping, import, payment allocation or identity matching is performed.',
      ],
      sections,
    };

    const outputDir = path.resolve(process.cwd(), 'tmp');
    await mkdir(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const jsonPath = path.join(outputDir, 'legacy-pos-receipt-evidence-' + stamp + '.json');
    const mdPath = path.join(outputDir, 'legacy-pos-receipt-evidence-' + stamp + '.md');
    await writeFile(jsonPath, JSON.stringify(report, null, 2), 'utf8');
    const lines = [
      '# Legacy POS receipt and sale evidence extract', '',
      '- Source: ' + report.source,
      '- Generated: ' + report.generatedAt,
      '- Scope: ' + report.scope,
      '- Privacy: patient identity fields excluded.', '',
      ...sections.flatMap(section => [
        '## ' + section.name,
        '- Status: ' + section.status,
        ...(section.rowCount !== undefined ? ['- Rows: ' + section.rowCount] : []),
        ...(section.note ? ['- Note: ' + section.note] : []),
        ...(section.rows ? ['\x60\x60\x60json', JSON.stringify(section.rows, null, 2), '\x60\x60\x60'] : []),
        '',
      ]),
      '## Safety and interpretation', '',
      ...report.safety.map(item => '- ' + item), '',
    ];
    await writeFile(mdPath, lines.join('\n'), 'utf8');
    console.log('LEGACY POS RECEIPT EVIDENCE EXTRACT COMPLETE');
    console.log('Completed sections: ' + sections.filter(s => s.status === 'complete').length + '/' + sections.length);
    console.log('Markdown report: ' + path.relative(process.cwd(), mdPath));
    console.log('JSON report: ' + path.relative(process.cwd(), jsonPath));
    console.log('READ-ONLY: no source or Veridian operational records were modified.');
  } finally {
    await pool.close();
  }
}

main().catch(error => {
  console.error('Legacy POS receipt evidence extract failed:', error);
  process.exitCode = 1;
});
