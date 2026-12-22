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
    requestTimeout: 90000,
  });

  const sections: Array<{ name: string; status: string; rows?: unknown[]; note?: string }> = [];
  const run = async (name: string, query: string) => {
    console.log('Checking ' + name + '...');
    try {
      const result = await pool.request().query(query);
      sections.push({ name, status: 'complete', rows: jsonSafe(result.recordset) as unknown[] });
    } catch (error) {
      const note = error instanceof Error ? error.message : String(error);
      sections.push({ name, status: 'failed', note });
      console.warn(name + ': ' + note);
    }
  };

  try {
    console.log('READ-ONLY LEGACY POS RECEIPT LINK INVESTIGATION');

    await run('POS transaction header classification and totals', \`SELECT
        tt.Description AS transactionType,
        l.Status_ID AS statusId,
        l.Log_Detail_Table AS logDetailTable,
        l.Log_Detail_Table_ID AS logDetailTableId,
        l.WareHouse_ID AS warehouseId,
        COUNT_BIG(*) AS transactionHeaderCount,
        COUNT_BIG(DISTINCT l.Origin_ID) AS distinctOriginCount,
        SUM(CASE WHEN l.Origin_ID IS NULL OR l.Origin_ID = 0 THEN 1 ELSE 0 END) AS headersWithoutOrigin,
        SUM(CASE WHEN l.Log_Detail_Table IS NULL OR LTRIM(RTRIM(l.Log_Detail_Table)) = '' THEN 1 ELSE 0 END) AS headersWithoutDetailTable,
        SUM(CASE WHEN l.Log_Detail_Table_ID IS NULL OR l.Log_Detail_Table_ID = 0 THEN 1 ELSE 0 END) AS headersWithoutDetailTableId,
        SUM(CONVERT(decimal(38, 4), ISNULL(l.Qty, 0))) AS headerQuantityTotal,
        SUM(CONVERT(decimal(38, 4), ISNULL(l.Amt, 0))) AS headerAmountTotal,
        MIN(l.Create_Dt) AS firstCreatedAt,
        MAX(l.Create_Dt) AS lastCreatedAt,
        COUNT_BIG(DISTINCT l.Create_By) AS distinctCreatorCount
      FROM dbo.Item_Tran_Log l
      INNER JOIN dbo.Tran_Types tt ON tt.Tran_Type_ID = l.Tran_Type_ID
      WHERE l.Tran_Type_ID = 9
      GROUP BY tt.Description, l.Status_ID, l.Log_Detail_Table, l.Log_Detail_Table_ID, l.WareHouse_ID
      ORDER BY l.Status_ID, l.Log_Detail_Table, l.Log_Detail_Table_ID, l.WareHouse_ID;\`);

    await run('POS transaction header to detail and inventory reconciliation', \`WITH pos_headers AS (
        SELECT l.Tran_Log_ID, l.Qty AS headerQty, l.Amt AS headerAmt, l.Create_Dt
        FROM dbo.Item_Tran_Log l WHERE l.Tran_Type_ID = 9
      ),
      detail_by_log AS (
        SELECT d.Tran_Log_ID, COUNT_BIG(*) AS detailRows,
          SUM(CONVERT(decimal(38, 4), d.Qty)) AS detailQty,
          SUM(CONVERT(decimal(38, 4), ISNULL(d.Gross_Amt, 0))) AS detailGross,
          SUM(CONVERT(decimal(38, 4), ISNULL(d.Discount_Amt, 0))) AS detailDiscount,
          SUM(CONVERT(decimal(38, 4), ISNULL(d.Net_Amt, 0))) AS detailNet
        FROM dbo.Item_Tran_Details_2 d
        INNER JOIN pos_headers h ON h.Tran_Log_ID = d.Tran_Log_ID
        GROUP BY d.Tran_Log_ID
      ),
      inventory_by_log AS (
        SELECT i.tran_log_id, COUNT_BIG(*) AS inventoryRows,
          COUNT_BIG(DISTINCT i.CashPostingID) AS cashPostingCount,
          SUM(CONVERT(decimal(38, 4), i.qty)) AS inventoryQty,
          SUM(CONVERT(decimal(38, 4), i.amt)) AS inventoryAmount
        FROM dbo.inventory i
        INNER JOIN pos_headers h ON h.Tran_Log_ID = i.tran_log_id
        WHERE i.tran_type_id = 9
        GROUP BY i.tran_log_id
      ),
      reconciled AS (
        SELECT h.Tran_Log_ID, h.headerQty, h.headerAmt, h.Create_Dt,
          ISNULL(d.detailRows, 0) AS detailRows, ISNULL(d.detailQty, 0) AS detailQty,
          ISNULL(d.detailGross, 0) AS detailGross, ISNULL(d.detailDiscount, 0) AS detailDiscount,
          ISNULL(d.detailNet, 0) AS detailNet, ISNULL(i.inventoryRows, 0) AS inventoryRows,
          ISNULL(i.cashPostingCount, 0) AS cashPostingCount,
          ISNULL(i.inventoryQty, 0) AS inventoryQty, ISNULL(i.inventoryAmount, 0) AS inventoryAmount
        FROM pos_headers h
        LEFT JOIN detail_by_log d ON d.Tran_Log_ID = h.Tran_Log_ID
        LEFT JOIN inventory_by_log i ON i.tran_log_id = h.Tran_Log_ID
      )
      SELECT COUNT_BIG(*) AS posHeaderCount,
        SUM(CASE WHEN detailRows = 0 THEN 1 ELSE 0 END) AS headersWithoutDetailRows,
        SUM(CASE WHEN inventoryRows = 0 THEN 1 ELSE 0 END) AS headersWithoutInventoryRows,
        SUM(CASE WHEN cashPostingCount = 0 THEN 1 ELSE 0 END) AS headersWithoutCashPosting,
        SUM(CASE WHEN detailRows > 0 AND detailQty <> headerQty THEN 1 ELSE 0 END) AS headersWithQuantityMismatch,
        SUM(CASE WHEN detailRows > 0 AND ABS(detailNet - headerAmt) > 0.01 THEN 1 ELSE 0 END) AS headersWithNetAmountMismatch,
        SUM(CASE WHEN inventoryRows > 0 AND inventoryQty <> detailQty THEN 1 ELSE 0 END) AS headersWithInventoryQuantityMismatch,
        SUM(detailRows) AS detailLineCount, SUM(inventoryRows) AS inventoryMovementCount,
        SUM(detailQty) AS detailQuantityTotal, SUM(detailGross) AS detailGrossTotal,
        SUM(detailDiscount) AS detailDiscountTotal, SUM(detailNet) AS detailNetTotal,
        SUM(inventoryQty) AS inventoryQuantityTotal, SUM(inventoryAmount) AS inventoryAmountTotal,
        MIN(Create_Dt) AS firstTransactionDate, MAX(Create_Dt) AS lastTransactionDate
      FROM reconciled;\`);

    await run('POS transaction header origin and receipt table schemas', \`SELECT
        s.name AS schemaName, t.name AS tableName, c.column_id AS columnOrder,
        c.name AS columnName, ty.name AS dataType, c.max_length AS maxLength
      FROM sys.tables t
      INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
      INNER JOIN sys.columns c ON c.object_id = t.object_id
      INNER JOIN sys.types ty ON ty.user_type_id = c.user_type_id
      WHERE s.name = N'dbo'
        AND (c.name IN (N'Origin_ID', N'Log_Detail_Table', N'Log_Detail_Table_ID')
          OR t.name IN (N'Patient_Pmt_History', N'patient_pmt_history_details', N'Invoice'))
      ORDER BY t.name, c.column_id;\`);

    await run('POS transaction logs linked to payment receipt headers', \`WITH pos_headers AS (
        SELECT Tran_Log_ID FROM dbo.Item_Tran_Log WHERE Tran_Type_ID = 9
      )
      SELECT COUNT_BIG(*) AS matchedPaymentHeaderRows,
        COUNT_BIG(DISTINCT p.tran_log_id) AS posTransactionLogsWithPaymentHeader,
        COUNT_BIG(DISTINCT CASE WHEN p.Receipt_ID IS NOT NULL AND p.Receipt_ID <> 0 THEN p.Receipt_ID END) AS distinctReceiptHeaders,
        SUM(CASE WHEN p.Receipt_ID IS NULL OR p.Receipt_ID = 0 THEN 1 ELSE 0 END) AS paymentHeadersWithoutReceipt
      FROM dbo.Patient_Pmt_History p
      INNER JOIN pos_headers h ON h.Tran_Log_ID = p.tran_log_id;\`);

    await run('POS cash postings linked to payment receipt detail rows', \`WITH pos_postings AS (
        SELECT DISTINCT CashPostingID FROM dbo.inventory
        WHERE tran_type_id = 9 AND CashPostingID IS NOT NULL
      )
      SELECT COUNT_BIG(*) AS matchedPaymentDetailRows,
        COUNT_BIG(DISTINCT p.CashPostingID) AS posCashPostingsWithPaymentDetails,
        COUNT_BIG(DISTINCT CASE WHEN p.receipt_id IS NOT NULL AND p.receipt_id <> 0 THEN p.receipt_id END) AS distinctPaymentDetailReceipts,
        SUM(CASE WHEN p.receipt_id IS NULL OR p.receipt_id = 0 THEN 1 ELSE 0 END) AS paymentDetailsWithoutReceipt,
        COUNT_BIG(DISTINCT h.Receipt_ID) AS distinctMatchedHeaderReceipts,
        COUNT_BIG(DISTINCT h.tran_log_id) AS distinctMatchedHeaderTransactionLogs
      FROM dbo.patient_pmt_history_details p
      INNER JOIN pos_postings pp ON pp.CashPostingID = p.CashPostingID
      LEFT JOIN dbo.Patient_Pmt_History h ON h.Receipt_ID = p.receipt_id;\`);

    await run('POS payment detail receipt linkage to POS transaction headers', \`WITH pos_postings AS (
        SELECT DISTINCT CashPostingID, tran_log_id FROM dbo.inventory
        WHERE tran_type_id = 9 AND CashPostingID IS NOT NULL
      ),
      pos_receipts AS (
        SELECT DISTINCT p.receipt_id FROM dbo.patient_pmt_history_details p
        INNER JOIN pos_postings pp ON pp.CashPostingID = p.CashPostingID
        WHERE p.receipt_id IS NOT NULL AND p.receipt_id <> 0
      )
      SELECT COUNT_BIG(*) AS paymentHeadersForPosReceiptCount,
        COUNT_BIG(DISTINCT h.Receipt_ID) AS distinctPosReceiptHeaders,
        COUNT_BIG(DISTINCT h.tran_log_id) AS distinctReceiptLinkedTransactionLogs,
        SUM(CASE WHEN h.tran_log_id IS NOT NULL AND l.Tran_Log_ID IS NOT NULL THEN 1 ELSE 0 END) AS receiptHeadersLinkedToPosType9
      FROM dbo.Patient_Pmt_History h
      INNER JOIN pos_receipts r ON r.receipt_id = h.Receipt_ID
      LEFT JOIN dbo.Item_Tran_Log l ON l.Tran_Log_ID = h.tran_log_id AND l.Tran_Type_ID = 9;\`);

    await run('POS type 9 cash posting metadata grouped without identifiers', \`WITH pos_postings AS (
        SELECT DISTINCT CashPostingID FROM dbo.inventory
        WHERE tran_type_id = 9 AND CashPostingID IS NOT NULL
      )
      SELECT c.BillingModuleID AS billingModuleId, c.FinancialCategoryID AS financialCategoryId,
        COUNT_BIG(*) AS postingCount, COUNT_BIG(DISTINCT c.PostingUser) AS distinctCashierCount,
        COUNT_BIG(DISTINCT c.ReceiptID) AS distinctPostingReceiptCount,
        SUM(CONVERT(decimal(38, 4), c.AmountCharged)) AS amountChargedTotal,
        SUM(CONVERT(decimal(38, 4), c.AmountPaid)) AS amountPaidTotal,
        SUM(CONVERT(decimal(38, 4), c.AmountDue)) AS amountDueTotal,
        MIN(c.PostingDate) AS firstPostingDate, MAX(c.PostingDate) AS lastPostingDate
      FROM dbo.CashPostingTable c
      INNER JOIN pos_postings p ON p.CashPostingID = c.CashPostingID
      GROUP BY c.BillingModuleID, c.FinancialCategoryID
      ORDER BY c.BillingModuleID, c.FinancialCategoryID;\`);

    const report = {
      generatedAt: new Date().toISOString(),
      source: required('LEGACY_SQLSERVER_SERVER') + '/' + required('LEGACY_SQLSERVER_DATABASE'),
      mode: 'read-only aggregate investigation of POS transaction headers and receipt/payment links',
      privacy: 'Only schema metadata, grouped counts, aggregate totals and date boundaries are exported. No patient names, product descriptions, receipt numbers, payment identifiers, transaction identifiers or cashier names are exported.',
      safety: [
        'All source queries are SELECT statements.',
        'No source or Veridian operational records are modified.',
        'POS transactions are scoped by the confirmed Tran_Types value 9 (POS Item Purchase).',
        'The report checks Item_Tran_Log, Item_Tran_Details_2, inventory, CashPostingTable and payment history using grouped aggregates only.',
        'Amounts and quantities are exploratory reconciliation totals, not certified financial totals.',
        'No patient identity matching or product mapping is performed.',
      ],
      sections,
    };

    const outputDir = path.resolve(process.cwd(), 'tmp');
    await mkdir(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const jsonPath = path.join(outputDir, 'legacy-pos-receipt-links-' + stamp + '.json');
    const mdPath = path.join(outputDir, 'legacy-pos-receipt-links-' + stamp + '.md');
    await writeFile(jsonPath, JSON.stringify(report, null, 2), 'utf8');
    const lines = [
      '# Legacy POS receipt-link investigation', '',
      '- Source: ' + report.source,
      '- Generated: ' + report.generatedAt,
      '- Mode: read-only aggregate investigation',
      '- Privacy: no individual patient, product, receipt, payment or cashier values exported.', '',
      ...sections.flatMap(section => [
        '## ' + section.name, '- Status: ' + section.status,
        ...(section.note ? ['- Note: ' + section.note] : []),
        ...(section.rows ? ['\`\`\`json', JSON.stringify(section.rows, null, 2), '\`\`\`'] : []), '',
      ]),
      '## Safety and interpretation', '',
      ...report.safety.map(item => '- ' + item), '',
    ];
    await writeFile(mdPath, lines.join('\n'), 'utf8');
    console.log('LEGACY POS RECEIPT-LINK INVESTIGATION COMPLETE');
    console.log('Completed sections: ' + sections.filter(s => s.status === 'complete').length + '/' + sections.length);
    console.log('Markdown report: ' + path.relative(process.cwd(), mdPath));
    console.log('JSON report: ' + path.relative(process.cwd(), jsonPath));
    console.log('READ-ONLY: no source or Veridian operational records were modified.');
  } finally {
    await pool.close();
  }
}

main().catch(error => {
  console.error('Legacy POS receipt-link investigation failed:', error);
  process.exitCode = 1;
});
