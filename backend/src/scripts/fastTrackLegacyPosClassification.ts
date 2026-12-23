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
const quote = (value: string): string => '[' + value.replace(/]/g, ']]') + ']';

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
      const result = await pool.request().query<any>(query);
      sections.push({ name, status: 'complete', rows: jsonSafe(result.recordset) as unknown[] });
    } catch (error) {
      const note = error instanceof Error ? error.message : String(error);
      sections.push({ name, status: 'failed', note });
      console.warn(name + ': ' + note);
    }
  };

  try {
    console.log('READ-ONLY LEGACY POS CLASSIFICATION FAST-TRACK');
    await run(
      'Inventory transaction type and effect dictionary candidates',
      `SELECT
          OBJECT_SCHEMA_NAME(fkc.referenced_object_id) AS referencedSchema,
          OBJECT_NAME(fkc.referenced_object_id) AS referencedTable,
          rc.name AS referencedCodeColumn,
          fk.name AS foreignKeyName,
          (SELECT COUNT(*) FROM sys.columns lc
            WHERE lc.object_id = fkc.referenced_object_id
              AND (lc.name LIKE '%name%' OR lc.name LIKE '%description%' OR lc.name LIKE '%title%')) AS descriptiveColumnCount
        FROM sys.foreign_key_columns fkc
        INNER JOIN sys.foreign_keys fk ON fk.object_id = fkc.constraint_object_id
        INNER JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
        INNER JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
        WHERE fkc.parent_object_id = OBJECT_ID(N'dbo.inventory')
          AND (pc.name LIKE '%type%' OR pc.name LIKE '%effect%')
        UNION
        SELECT s.name, t.name, c.name, N'<name-based candidate>',
          (SELECT COUNT(*) FROM sys.columns lc
            WHERE lc.object_id = t.object_id
              AND (lc.name LIKE '%name%' OR lc.name LIKE '%description%' OR lc.name LIKE '%title%'))
        FROM sys.tables t
        INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
        INNER JOIN sys.columns c ON c.object_id = t.object_id
        WHERE (t.name LIKE '%type%' OR t.name LIKE '%effect%')
          AND (c.name LIKE '%id%' OR c.name LIKE '%code%')
        ORDER BY referencedSchema, referencedTable;`,
    );

    await run(
      'Transaction type dictionary values',
      `SELECT TOP 100 * FROM dbo.Tran_Types ORDER BY Tran_Type_ID;`,
    );

    await run(
      'Inventory effect dictionary values',
      `SELECT TOP 100 * FROM dbo.effects ORDER BY code;`,
    );

    await run(
      'Legacy transaction and receipt header schema candidates',
      `SELECT
          s.name AS schemaName,
          t.name AS tableName,
          c.name AS columnName,
          ty.name AS dataType,
          c.max_length AS maxLength
        FROM sys.tables t
        INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
        INNER JOIN sys.columns c ON c.object_id = t.object_id
        INNER JOIN sys.types ty ON ty.user_type_id = c.user_type_id
        WHERE c.name LIKE '%Tran_Log%'
           OR c.name LIKE '%Receipt%'
           OR c.name LIKE '%Invoice%'
           OR c.name LIKE '%CashPosting%'
        ORDER BY s.name, t.name, c.column_id;`,
    );

    await run(
      'POS transaction header, detail and return table schemas',
      `SELECT
          s.name AS schemaName,
          t.name AS tableName,
          c.column_id AS columnOrder,
          c.name AS columnName,
          ty.name AS dataType,
          c.max_length AS maxLength,
          c.is_nullable AS isNullable
        FROM sys.tables t
        INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
        INNER JOIN sys.columns c ON c.object_id = t.object_id
        INNER JOIN sys.types ty ON ty.user_type_id = c.user_type_id
        WHERE s.name = N'dbo'
          AND t.name IN (
            N'Item_Tran_Log', N'Item_Detail_Log', N'Item_Tran_Details_2',
            N'Item_Returns', N'Tran_Log_Map', N'CashPostingTable',
            N'CashPostingSessionItemTable', N'CashPostingSessionTable'
          )
        ORDER BY t.name, c.column_id;`,
    );

    await run(
      'POS transaction header foreign-key relationships',
      `SELECT
          OBJECT_SCHEMA_NAME(fkc.parent_object_id) AS parentSchema,
          OBJECT_NAME(fkc.parent_object_id) AS parentTable,
          pc.name AS parentColumn,
          OBJECT_SCHEMA_NAME(fkc.referenced_object_id) AS referencedSchema,
          OBJECT_NAME(fkc.referenced_object_id) AS referencedTable,
          rc.name AS referencedColumn,
          fk.name AS foreignKeyName
        FROM sys.foreign_key_columns fkc
        INNER JOIN sys.foreign_keys fk ON fk.object_id = fkc.constraint_object_id
        INNER JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
        INNER JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
        WHERE fkc.parent_object_id IN (
          OBJECT_ID(N'dbo.Item_Tran_Log'), OBJECT_ID(N'dbo.Item_Detail_Log'),
          OBJECT_ID(N'dbo.Item_Tran_Details_2'), OBJECT_ID(N'dbo.Item_Returns'),
          OBJECT_ID(N'dbo.Tran_Log_Map'), OBJECT_ID(N'dbo.inventory')
        )
           OR fkc.referenced_object_id IN (
          OBJECT_ID(N'dbo.Item_Tran_Log'), OBJECT_ID(N'dbo.Item_Detail_Log'),
          OBJECT_ID(N'dbo.Item_Tran_Details_2'), OBJECT_ID(N'dbo.Item_Returns'),
          OBJECT_ID(N'dbo.Tran_Log_Map'), OBJECT_ID(N'dbo.inventory')
        )
        ORDER BY parentTable, referencedTable;`,
    );

    await run(
      'POS type 9 transaction and receipt linkage aggregates',
      `WITH pos_inventory AS (
          SELECT
            i.CashPostingID,
            i.tran_log_id,
            i.detail_log_id,
            i.invoice_item_id,
            i.create_date,
            i.create_by,
            i.qty,
            i.amt
          FROM dbo.inventory i
          WHERE i.tran_type_id = 9
        ),
        pos_postings AS (
          SELECT DISTINCT CashPostingID
          FROM pos_inventory
          WHERE CashPostingID IS NOT NULL
        ),
        pos_sessions AS (
          SELECT
            si.CashPostingID,
            COUNT_BIG(DISTINCT s.SessionID) AS sessionCount,
            COUNT_BIG(DISTINCT NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(50), s.ReceiptID))), N'')) AS receiptCount,
            MIN(s.PostingDate) AS firstSessionDate,
            MAX(s.PostingDate) AS lastSessionDate
          FROM dbo.CashPostingSessionItemTable si
          INNER JOIN dbo.CashPostingSessionTable s ON s.SessionID = si.SessionID
          INNER JOIN pos_postings pp ON pp.CashPostingID = si.CashPostingID
          GROUP BY si.CashPostingID
        )
        SELECT
          COUNT_BIG(*) AS posInventoryMovementRows,
          COUNT_BIG(DISTINCT p.CashPostingID) AS distinctCashPostingCount,
          COUNT_BIG(DISTINCT p.tran_log_id) AS distinctTransactionLogCount,
          COUNT_BIG(DISTINCT p.detail_log_id) AS distinctDetailLogCount,
          COUNT_BIG(DISTINCT p.invoice_item_id) AS distinctInvoiceItemCount,
          SUM(CONVERT(decimal(38, 4), p.qty)) AS quantityTotal,
          SUM(CONVERT(decimal(38, 4), p.amt)) AS inventoryAmountTotal,
          MIN(p.create_date) AS firstMovementDate,
          MAX(p.create_date) AS lastMovementDate,
          COUNT_BIG(DISTINCT c.ReceiptID) AS distinctPostingReceiptCount,
          COUNT_BIG(DISTINCT CASE WHEN ps.sessionCount > 0 THEN p.CashPostingID END) AS postingsWithSession,
          COUNT_BIG(DISTINCT CASE WHEN ps.receiptCount > 0 THEN p.CashPostingID END) AS postingsWithSessionReceipt,
          SUM(ISNULL(ps.sessionCount, 0)) AS linkedSessionCountAcrossPostings,
          SUM(ISNULL(ps.receiptCount, 0)) AS linkedReceiptCountAcrossPostings,
          COUNT_BIG(DISTINCT p.create_by) AS distinctCreatorCount
        FROM pos_inventory p
        LEFT JOIN dbo.CashPostingTable c ON c.CashPostingID = p.CashPostingID
        LEFT JOIN pos_sessions ps ON ps.CashPostingID = p.CashPostingID;`,
    );

    await run(
      'POS type 9 header coverage and line-item cardinality',
      `WITH pos_logs AS (
          SELECT
            tran_log_id,
            detail_log_id,
            COUNT_BIG(*) AS movementRows,
            COUNT_BIG(DISTINCT CashPostingID) AS postingCount,
            COUNT_BIG(DISTINCT invoice_item_id) AS invoiceItemCount,
            SUM(CONVERT(decimal(38, 4), qty)) AS quantityTotal,
            SUM(CONVERT(decimal(38, 4), amt)) AS amountTotal
          FROM dbo.inventory
          WHERE tran_type_id = 9
          GROUP BY tran_log_id, detail_log_id
        )
        SELECT
          COUNT_BIG(*) AS posTransactionDetailGroups,
          SUM(movementRows) AS posMovementRows,
          COUNT_BIG(DISTINCT tran_log_id) AS distinctPosTransactionLogs,
          COUNT_BIG(DISTINCT detail_log_id) AS distinctPosDetailLogs,
          SUM(CASE WHEN tran_log_id IS NULL THEN 1 ELSE 0 END) AS groupsWithoutTransactionLog,
          SUM(CASE WHEN detail_log_id IS NULL THEN 1 ELSE 0 END) AS groupsWithoutDetailLog,
          SUM(CASE WHEN postingCount = 0 THEN 1 ELSE 0 END) AS groupsWithoutCashPosting,
          SUM(CASE WHEN invoiceItemCount = 0 THEN 1 ELSE 0 END) AS groupsWithoutInvoiceItem,
          SUM(quantityTotal) AS quantityTotal,
          SUM(amountTotal) AS amountTotal
        FROM pos_logs;`,
    );

    await run(
      'POS type 9 returns and reversal linkage aggregates',
      `WITH pos_logs AS (
          SELECT DISTINCT tran_log_id
          FROM dbo.inventory
          WHERE tran_type_id = 9 AND tran_log_id IS NOT NULL
        )
        SELECT
          COUNT_BIG(*) AS returnRows,
          COUNT_BIG(DISTINCT r.Tran_Log_ID) AS distinctReturnTransactionLogs,
          COUNT_BIG(DISTINCT r.Old_Tran_Log_ID) AS distinctOriginalTransactionLogs,
          SUM(CASE WHEN p.tran_log_id IS NOT NULL THEN 1 ELSE 0 END) AS returnRowsLinkedToPosTransactions
        FROM dbo.Item_Returns r
        LEFT JOIN pos_logs p ON p.tran_log_id = r.Old_Tran_Log_ID;`,
    );

    await run(
      'Inventory movements by effect, transaction type and billing module',
      `SELECT
          i.effect AS inventoryEffect,
          i.tran_type_id AS transactionTypeId,
          c.BillingModuleID AS billingModuleId,
          ISNULL(b.Name, N'<no cash posting / unknown module>') AS billingModuleName,
          COUNT_BIG(*) AS movementRows,
          COUNT_BIG(DISTINCT i.CashPostingID) AS distinctCashPostingIds,
          SUM(CONVERT(decimal(38, 4), i.qty)) AS quantityTotal,
          SUM(CONVERT(decimal(38, 4), i.amt)) AS amountTotal,
          MIN(i.create_date) AS firstCreatedAt,
          MAX(i.create_date) AS lastCreatedAt
        FROM dbo.inventory i
        LEFT JOIN dbo.CashPostingTable c ON c.CashPostingID = i.CashPostingID
        LEFT JOIN dbo.Billing_Modules b ON b.Billing_Module_ID = c.BillingModuleID
        GROUP BY i.effect, i.tran_type_id, c.BillingModuleID, b.Name
        ORDER BY i.tran_type_id, i.effect, c.BillingModuleID;`,
    );

    await run(
      'Inventory to transaction-detail cardinality by detail log',
      `WITH detail_counts AS (
          SELECT Detail_Log_ID, COUNT_BIG(*) AS detailRows
          FROM dbo.Item_Tran_Details_2
          WHERE Detail_Log_ID IS NOT NULL
          GROUP BY Detail_Log_ID
        ),
        inventory_classified AS (
          SELECT i.detail_log_id, i.CashPostingID,
                 c.BillingModuleID,
                 ISNULL(d.detailRows, 0) AS matchingDetailRows
          FROM dbo.inventory i
          LEFT JOIN detail_counts d ON d.Detail_Log_ID = i.detail_log_id
          LEFT JOIN dbo.CashPostingTable c ON c.CashPostingID = i.CashPostingID
        )
        SELECT
          BillingModuleID AS billingModuleId,
          matchingDetailRows,
          COUNT_BIG(*) AS inventoryRows,
          COUNT_BIG(DISTINCT CashPostingID) AS distinctCashPostingIds
        FROM inventory_classified
        GROUP BY BillingModuleID, matchingDetailRows
        ORDER BY BillingModuleID, matchingDetailRows;`,
    );

    await run(
      'Transaction detail coverage by billing module using detail log',
      `WITH inventory_by_detail AS (
          SELECT detail_log_id, COUNT_BIG(*) AS inventoryRows,
                 COUNT_BIG(DISTINCT CashPostingID) AS cashPostingCount,
                 MIN(CashPostingID) AS oneCashPostingID
          FROM dbo.inventory
          WHERE detail_log_id IS NOT NULL
          GROUP BY detail_log_id
        )
        SELECT
          c.BillingModuleID AS billingModuleId,
          ISNULL(b.Name, N'<unlinked / unknown>') AS billingModuleName,
          COUNT_BIG(*) AS transactionDetailRows,
          SUM(CASE WHEN i.inventoryRows IS NOT NULL THEN 1 ELSE 0 END) AS detailRowsWithInventory,
          SUM(CASE WHEN i.inventoryRows IS NULL THEN 1 ELSE 0 END) AS detailRowsWithoutInventory,
          SUM(CASE WHEN i.inventoryRows > 1 THEN 1 ELSE 0 END) AS detailRowsWithMultipleInventoryMovements,
          SUM(CONVERT(decimal(38, 4), d.Qty)) AS detailQuantityTotal,
          SUM(CONVERT(decimal(38, 4), d.Net_Amt)) AS detailNetAmountTotal,
          MIN(d.Create_Dt) AS firstDetailDate,
          MAX(d.Create_Dt) AS lastDetailDate
        FROM dbo.Item_Tran_Details_2 d
        LEFT JOIN inventory_by_detail i ON i.detail_log_id = d.Detail_Log_ID
        LEFT JOIN dbo.CashPostingTable c ON c.CashPostingID = i.oneCashPostingID
        LEFT JOIN dbo.Billing_Modules b ON b.Billing_Module_ID = c.BillingModuleID
        GROUP BY c.BillingModuleID, b.Name
        ORDER BY c.BillingModuleID;`,
    );

    await run(
      'Cash Sales module inventory and session cross-check',
      `SELECT
          COUNT_BIG(DISTINCT c.CashPostingID) AS cashSalesPostingCount,
          COUNT_BIG(DISTINCT i.CashPostingID) AS cashSalesPostingsWithInventory,
          COUNT_BIG(DISTINCT s.SessionID) AS cashSalesSessions,
          COUNT_BIG(DISTINCT NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(50), s.ReceiptID))), N'')) AS cashSalesReceiptKeys,
          COUNT_BIG(DISTINCT d.Detail_Log_ID) AS cashSalesDetailLogKeys,
          MIN(c.PostingDate) AS firstCashSalesPosting,
          MAX(c.PostingDate) AS lastCashSalesPosting
        FROM dbo.CashPostingTable c
        LEFT JOIN dbo.inventory i ON i.CashPostingID = c.CashPostingID
        LEFT JOIN dbo.CashPostingSessionItemTable si ON si.CashPostingID = c.CashPostingID
        LEFT JOIN dbo.CashPostingSessionTable s ON s.SessionID = si.SessionID
        LEFT JOIN dbo.Item_Tran_Details_2 d ON d.Detail_Log_ID = i.detail_log_id
        WHERE c.BillingModuleID = 5;`,
    );

    const report = {
      generatedAt: new Date().toISOString(),
      source: required('LEGACY_SQLSERVER_SERVER') + '/' + required('LEGACY_SQLSERVER_DATABASE'),
      mode: 'read-only aggregate POS transaction header and receipt linkage investigation',
      privacy: 'Only classification metadata, grouped aggregate counts, sums and date boundaries are exported. No patient, product, receipt, payment or transaction identifiers/values are selected.',
      safety: [
        'All source queries are SELECT statements.',
        'No source or Veridian operational records are modified.',
        'The detail-log cardinality report groups detail rows before joining to prevent transaction-log fan-out from inflating counts.',
        'Amounts and quantities remain exploratory aggregates, not certified sales totals.',
        'Cash Sales billing module is not assumed to represent all standalone POS sales.',
        'POS Item Purchase is identified from Tran_Types type 9; type 1 Claims Transaction is not classified as standalone POS.',
        'POS linkage output contains grouped counts and date boundaries only; no receipt, product, cashier or transaction identifiers/values are exported.',
      ],
      sections,
    };

    const outputDir = path.resolve(process.cwd(), 'tmp');
    await mkdir(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const jsonPath = path.join(outputDir, 'legacy-pos-classification-fast-track-' + stamp + '.json');
    const mdPath = path.join(outputDir, 'legacy-pos-classification-fast-track-' + stamp + '.md');
    await writeFile(jsonPath, JSON.stringify(report, null, 2), 'utf8');
    const lines = [
      '# Legacy POS classification fast-track',
      '',
      '- Source: ' + report.source,
      '- Generated: ' + report.generatedAt,
      '- Mode: read-only aggregate investigation',
      '- Privacy: no individual patient, product, receipt, payment or transaction values exported.',
      '',
      ...sections.flatMap(section => [
        '## ' + section.name,
        '- Status: ' + section.status,
        ...(section.note ? ['- Note: ' + section.note] : []),
        ...(section.rows ? ['```json', JSON.stringify(section.rows, null, 2), '```'] : []),
        '',
      ]),
      '## Safety and interpretation',
      '',
      ...report.safety.map(item => '- ' + item),
      '',
    ];
    await writeFile(mdPath, lines.join('\n'), 'utf8');
    console.log('LEGACY POS CLASSIFICATION FAST-TRACK COMPLETE');
    console.log('Completed sections: ' + sections.filter(s => s.status === 'complete').length + '/' + sections.length);
    console.log('Markdown report: ' + path.relative(process.cwd(), mdPath));
    console.log('JSON report: ' + path.relative(process.cwd(), jsonPath));
    console.log('READ-ONLY: no source or Veridian operational records were modified.');
  } finally {
    await pool.close();
  }
}

main().catch(error => {
  console.error('Legacy POS classification fast-track failed:', error);
  process.exitCode = 1;
});
