import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sql from 'mssql';

const q = (value: string) => '[' + value.replace(/]/g, ']]') + ']';
const table = (name: string) => '[dbo].' + q(name);
const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error('Missing required environment variable: ' + name);
  return value;
};
const num = (value: unknown) => value == null ? 0 : Number(value);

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
    requestTimeout: 600000,
  });

  try {
    console.log('READ-ONLY LEGACY IDENTITY / PAYMENT DETAIL AUDIT');
    console.log('Aggregate counts only; no patient, folder, card or receipt identifiers are exported.');

    console.log('[1/3] Checking patient and POS folder matches...');
    const folder = await pool.request().query<any>(`
      SET NOCOUNT ON;

      IF OBJECT_ID('tempdb..#patient_keys') IS NOT NULL DROP TABLE #patient_keys;
      IF OBJECT_ID('tempdb..#pos_folder_keys') IS NOT NULL DROP TABLE #pos_folder_keys;
      IF OBJECT_ID('tempdb..#pos_alt_keys') IS NOT NULL DROP TABLE #pos_alt_keys;
      IF OBJECT_ID('tempdb..#pos_raw') IS NOT NULL DROP TABLE #pos_raw;

      -- Materialize each source once; all indexes are temporary and live only in tempdb.
      SELECT
        NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [Folder_No]))), N'') COLLATE DATABASE_DEFAULT AS k,
        COUNT_BIG(*) AS c
      INTO #patient_keys
      FROM ${table('Patients')}
      GROUP BY NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [Folder_No]))), N'')
      OPTION (RECOMPILE);

      CREATE CLUSTERED INDEX IX_patient_keys_k ON #patient_keys(k);

      SELECT
        NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [folder_no]))), N'') COLLATE DATABASE_DEFAULT AS folder_no_key,
        NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [FolderNum]))), N'') COLLATE DATABASE_DEFAULT AS folder_num_key
      INTO #pos_raw
      FROM ${table('posdata')}
      OPTION (RECOMPILE);

      SELECT folder_no_key AS k, COUNT_BIG(*) AS c
      INTO #pos_folder_keys
      FROM #pos_raw
      GROUP BY folder_no_key;

      CREATE CLUSTERED INDEX IX_pos_folder_keys_k ON #pos_folder_keys(k);

      SELECT folder_num_key AS k, COUNT_BIG(*) AS c
      INTO #pos_alt_keys
      FROM #pos_raw
      GROUP BY folder_num_key;

      CREATE CLUSTERED INDEX IX_pos_alt_keys_k ON #pos_alt_keys(k);

      SELECT
        (SELECT SUM(c) FROM #patient_keys) AS patient_rows,
        (SELECT SUM(CASE WHEN k IS NOT NULL THEN c ELSE 0 END) FROM #patient_keys) AS patient_folder_nonblank_rows,
        (SELECT COUNT_BIG(*) FROM #patient_keys WHERE k IS NOT NULL) AS patient_folder_distinct_keys,
        (SELECT COUNT_BIG(*) FROM #patient_keys WHERE k IS NOT NULL AND c > 1) AS patient_folder_duplicate_groups,
        (SELECT SUM(CASE WHEN k IS NOT NULL AND c > 1 THEN c ELSE 0 END) FROM #patient_keys) AS patient_rows_with_duplicate_folder,
        (SELECT SUM(c) FROM #pos_folder_keys) AS pos_rows,
        (SELECT SUM(CASE WHEN p.k IS NOT NULL THEN p.c ELSE 0 END) FROM #pos_folder_keys p) AS pos_folder_no_nonblank_rows,
        (SELECT COUNT_BIG(*) FROM #pos_folder_keys WHERE k IS NOT NULL) AS pos_folder_no_distinct_keys,
        (SELECT COUNT_BIG(*) FROM #pos_folder_keys WHERE k IS NOT NULL AND c > 1) AS pos_folder_no_duplicate_groups,
        (SELECT SUM(p.c) FROM #pos_folder_keys p INNER JOIN #patient_keys t ON t.k = p.k WHERE p.k IS NOT NULL) AS pos_folder_no_matched_rows,
        (SELECT SUM(p.c) FROM #pos_folder_keys p INNER JOIN #patient_keys t ON t.k = p.k WHERE p.k IS NOT NULL AND t.c > 1) AS pos_rows_matching_ambiguous_patient_folder,
        (SELECT SUM(a.c) FROM #pos_alt_keys a INNER JOIN #patient_keys t ON t.k = a.k WHERE a.k IS NOT NULL) AS pos_folder_num_matched_rows;

      DROP TABLE #pos_alt_keys;
      DROP TABLE #pos_folder_keys;
      DROP TABLE #pos_raw;
      DROP TABLE #patient_keys;
    `);

    console.log('[2/3] Checking agreement between POS folder fields...');
    const agreement = await pool.request().query<any>(`
      SELECT
        COUNT_BIG(*) AS total_rows,
        SUM(CASE WHEN NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [FolderNum]))), N'') IS NULL
                   AND NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [folder_no]))), N'') IS NULL THEN 1 ELSE 0 END) AS both_blank,
        SUM(CASE WHEN NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [FolderNum]))), N'') IS NULL
                   AND NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [folder_no]))), N'') IS NOT NULL THEN 1 ELSE 0 END) AS folder_num_only_blank,
        SUM(CASE WHEN NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [FolderNum]))), N'') IS NOT NULL
                   AND NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [folder_no]))), N'') IS NULL THEN 1 ELSE 0 END) AS folder_no_only_blank,
        SUM(CASE WHEN NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [FolderNum]))), N'') =
                       NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [folder_no]))), N'')
                   AND NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [FolderNum]))), N'') IS NOT NULL THEN 1 ELSE 0 END) AS equal_nonblank,
        SUM(CASE WHEN NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [FolderNum]))), N'') IS NOT NULL
                   AND NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [folder_no]))), N'') IS NOT NULL
                   AND NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [FolderNum]))), N'') <>
                       NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [folder_no]))), N'') THEN 1 ELSE 0 END) AS different_nonblank
      FROM ${table('posdata')};
    `);

    console.log('[3/3] Checking receipt and payment-detail relationships...');
    const payment = await pool.request().query<any>(`
      WITH canonical AS (
        SELECT NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [Receipt_ID]))), N'') AS k, COUNT_BIG(*) AS c
        FROM ${table('Patient_Pmt_History')}
        GROUP BY NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [Receipt_ID]))), N'')
      ),
      copied AS (
        SELECT NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [Receipt_ID]))), N'') AS k, COUNT_BIG(*) AS c
        FROM ${table('patient_pmt_history_copy')}
        GROUP BY NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [Receipt_ID]))), N'')
      ),
      details AS (
        SELECT NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [receipt_id]))), N'') AS k, COUNT_BIG(*) AS c
        FROM ${table('patient_pmt_history_details')}
        GROUP BY NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [receipt_id]))), N'')
      )
      SELECT
        (SELECT SUM(c) FROM canonical) AS canonical_receipt_rows,
        (SELECT COUNT_BIG(*) FROM canonical WHERE k IS NOT NULL) AS canonical_distinct_receipts,
        (SELECT COUNT_BIG(*) FROM canonical WHERE k IS NOT NULL AND c > 1) AS canonical_duplicate_receipt_groups,
        (SELECT SUM(c) FROM copied) AS copied_receipt_rows,
        (SELECT COUNT_BIG(*) FROM copied WHERE k IS NOT NULL) AS copied_distinct_receipts,
        (SELECT COUNT_BIG(*) FROM copied WHERE k IS NOT NULL AND c > 1) AS copied_duplicate_receipt_groups,
        (SELECT SUM(c) FROM details) AS detail_rows,
        (SELECT COUNT_BIG(*) FROM details WHERE k IS NOT NULL) AS detail_distinct_receipts,
        (SELECT COUNT_BIG(*) FROM details WHERE k IS NOT NULL AND c > 1) AS receipts_with_multiple_detail_rows,
        (SELECT MAX(c) FROM details WHERE k IS NOT NULL) AS maximum_detail_rows_per_receipt,
        (SELECT COUNT_BIG(*) FROM ${table('patient_pmt_history_details')} d
          WHERE EXISTS (SELECT 1 FROM canonical c
            WHERE c.k = NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), d.[receipt_id]))), N''))) AS detail_rows_matching_canonical_receipt,
        (SELECT COUNT_BIG(*) FROM ${table('patient_pmt_history_details')} d
          WHERE EXISTS (SELECT 1 FROM copied c
            WHERE c.k = NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), d.[receipt_id]))), N''))) AS detail_rows_matching_copied_receipt;
    `);

    const report = {
      generatedAt: new Date().toISOString(),
      source: required('LEGACY_SQLSERVER_SERVER') + '/' + required('LEGACY_SQLSERVER_DATABASE'),
      mode: 'read-only aggregate verification',
      privacy: 'Only aggregate counts and fixed table/column labels are exported. No patient, folder, card, receipt or transaction values are exported.',
      patientFolder: Object.fromEntries(Object.entries(folder.recordset[0] || {}).map(([key, value]) => [key, num(value)])),
      posFolderFieldAgreement: Object.fromEntries(Object.entries(agreement.recordset[0] || {}).map(([key, value]) => [key, num(value)])),
      paymentReceiptStructure: Object.fromEntries(Object.entries(payment.recordset[0] || {}).map(([key, value]) => [key, num(value)])),
      interpretation: [
        'A POS folder match is ambiguous if the corresponding Patients.Folder_No occurs more than once.',
        'FolderNum and folder_no are compared after trimming whitespace only; differences may be meaningful.',
        'Multiple payment detail rows per receipt may be legitimate and do not prove duplicate payments.',
        'This audit does not create mappings, allocate payments, import records or modify source/operational data.',
      ],
    };

    const outputDir = path.resolve(process.cwd(), 'tmp');
    await mkdir(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const jsonPath = path.join(outputDir, 'legacy-identity-payment-detail-audit-' + stamp + '.json');
    const mdPath = path.join(outputDir, 'legacy-identity-payment-detail-audit-' + stamp + '.md');
    await writeFile(jsonPath, JSON.stringify(report, null, 2), 'utf8');
    const lines = [
      '# Legacy identity and payment detail audit', '',
      '- Source: ' + report.source,
      '- Generated: ' + report.generatedAt,
      '- Mode: read-only aggregate verification', '',
      '## Patient folder verification', '',
      ...Object.entries(report.patientFolder).map(([key, value]) => '- ' + key + ': ' + value), '',
      '## POS folder field agreement', '',
      ...Object.entries(report.posFolderFieldAgreement).map(([key, value]) => '- ' + key + ': ' + value), '',
      '## Payment receipt structure', '',
      ...Object.entries(report.paymentReceiptStructure).map(([key, value]) => '- ' + key + ': ' + value), '',
      '## Interpretation and safety', '',
      ...report.interpretation.map(item => '- ' + item),
      '- No raw patient or financial values were exported.',
      '- No source or Veridian operational records were changed.', '',
    ];
    await writeFile(mdPath, lines.join('\n'), 'utf8');
    console.log('LEGACY IDENTITY / PAYMENT DETAIL AUDIT COMPLETE');
    console.log('Markdown report: ' + path.relative(process.cwd(), mdPath));
    console.log('JSON report: ' + path.relative(process.cwd(), jsonPath));
    console.log('READ-ONLY: no source or operational Veridian records were modified.');
  } finally {
    await pool.close();
  }
}

main().catch(error => {
  console.error('Legacy identity/payment detail audit failed:', error);
  process.exitCode = 1;
});
