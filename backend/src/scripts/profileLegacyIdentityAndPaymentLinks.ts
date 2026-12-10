import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sql from 'mssql';

type Metric = { label: string; source: string; target: string; sourceRows: number; nonBlankRows: number; distinctValues: number; duplicateGroups: number; matchingRows: number; matchingDistinctValues: number; status: string };
const q = (value: string) => '[' + value.replace(/]/g, ']]') + ']';
const table = (schema: string, name: string) => q(schema) + '.' + q(name);
const n = (value: string | number | bigint | null | undefined) => value == null ? 0 : Number(value);
const keyExpr = (alias: string, column: string) => `NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), ${alias}.${q(column)}))), N'')`;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error('Missing required environment variable: ' + name);
  return value;
}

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
    requestTimeout: 180000,
  });

  const metrics: Metric[] = [];
  const skipped: Array<{ label: string; reason: string }> = [];
  const exists = async (schema: string, name: string, column: string) => {
    // Resolve metadata by its catalog components. OBJECT_ID/COL_LENGTH with a
    // dynamically supplied two-part name can trigger slow name resolution on
    // some legacy SQL Server configurations.
    const result = await pool.request()
      .input('schemaName', sql.NVarChar(128), schema)
      .input('tableName', sql.NVarChar(128), name)
      .input('columnName', sql.NVarChar(128), column)
      .query<{ found: number }>(`
        SELECT CASE WHEN EXISTS (
          SELECT 1
          FROM sys.tables t
          INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
          INNER JOIN sys.columns c ON c.object_id = t.object_id
          WHERE s.name = @schemaName AND t.name = @tableName AND c.name = @columnName
        ) THEN 1 ELSE 0 END AS found;
      `);
    return result.recordset[0]?.found === 1;
  };

  const compare = async (
    label: string, sourceSchema: string, sourceTable: string, sourceColumn: string,
    targetSchema: string, targetTable: string, targetColumn: string,
  ) => {
    const sourceName = sourceSchema + '.' + sourceTable + '.' + sourceColumn;
    const targetName = targetSchema + '.' + targetTable + '.' + targetColumn;
    const startedAt = Date.now();
    console.log('Checking: ' + label + ' (' + sourceName + ' -> ' + targetName + ')');
    if (!(await exists(sourceSchema, sourceTable, sourceColumn))) {
      skipped.push({ label, reason: 'Source table or column not found: ' + sourceName });
      console.log('Skipped: ' + label + ' (source table or column not found)');
      return;
    }
    if (!(await exists(targetSchema, targetTable, targetColumn))) {
      skipped.push({ label, reason: 'Target table or column not found: ' + targetName });
      console.log('Skipped: ' + label + ' (target table or column not found)');
      return;
    }
    const sourceKey = keyExpr('s', sourceColumn);
    const targetKey = keyExpr('p', targetColumn);
    const result = await pool.request().query<{
      sourceRows: string | number; nonBlankRows: string | number; distinctValues: string | number;
      duplicateGroups: string | number; matchingRows: string | number; matchingDistinctValues: string | number;
    }>(`
      -- Aggregate the source once. The previous scalar-subquery version could
      -- rescan large legacy tables several times for every comparison.
      WITH source_grouped AS (
        SELECT ${sourceKey} AS match_key, COUNT_BIG(*) AS key_rows
        FROM ${table(sourceSchema, sourceTable)} s
        GROUP BY ${sourceKey}
      ), target_values AS (
        SELECT DISTINCT ${targetKey} AS match_key
        FROM ${table(targetSchema, targetTable)} p
        WHERE ${targetKey} IS NOT NULL
      )
      SELECT
        SUM(g.key_rows) AS sourceRows,
        SUM(CASE WHEN g.match_key IS NOT NULL THEN g.key_rows ELSE CONVERT(bigint, 0) END) AS nonBlankRows,
        SUM(CASE WHEN g.match_key IS NOT NULL THEN CONVERT(bigint, 1) ELSE CONVERT(bigint, 0) END) AS distinctValues,
        SUM(CASE WHEN g.match_key IS NOT NULL AND g.key_rows > 1 THEN CONVERT(bigint, 1) ELSE CONVERT(bigint, 0) END) AS duplicateGroups,
        SUM(CASE WHEN g.match_key IS NOT NULL AND t.match_key IS NOT NULL THEN g.key_rows ELSE CONVERT(bigint, 0) END) AS matchingRows,
        SUM(CASE WHEN g.match_key IS NOT NULL AND t.match_key IS NOT NULL THEN CONVERT(bigint, 1) ELSE CONVERT(bigint, 0) END) AS matchingDistinctValues
      FROM source_grouped g
      LEFT JOIN target_values t ON t.match_key = g.match_key;
    `);
    const row = result.recordset[0];
    metrics.push({
      label, source: sourceName, target: targetName,
      sourceRows: n(row?.sourceRows), nonBlankRows: n(row?.nonBlankRows),
      distinctValues: n(row?.distinctValues), duplicateGroups: n(row?.duplicateGroups),
      matchingRows: n(row?.matchingRows), matchingDistinctValues: n(row?.matchingDistinctValues),
      status: 'candidate match only; not proof of identity',
    });
    console.log('Completed: ' + label + ' in ' + ((Date.now() - startedAt) / 1000).toFixed(1) + 's');
  };

  try {
    console.log('READ-ONLY LEGACY IDENTITY / PAYMENT LINK PROFILE');
    console.log('Aggregate counts only. No patient identifiers, names, descriptions or transaction values are exported.');

    // Patient identity candidates: folder/OPD identifiers are compared after trimming whitespace only.
    await compare('HAMS patient OPD to patient folder', 'dbo', 'HamsPatientInfo', 'NewOPDID', 'dbo', 'Patients', 'Folder_No');
    await compare('HAMS patients OPD to patient folder', 'dbo', 'HamsPatientsInfo', 'OPDNo', 'dbo', 'Patients', 'Folder_No');
    await compare('POS folder number to patient folder', 'dbo', 'posdata', 'FolderNum', 'dbo', 'Patients', 'Folder_No');
    await compare('POS folder_no to patient folder', 'dbo', 'posdata', 'folder_no', 'dbo', 'Patients', 'Folder_No');
    await compare('Temporary balance folder to patient folder', 'dbo', 'TempBal', 'Folder_No', 'dbo', 'Patients', 'Folder_No');

    // POS card and patient references; Patid is deliberately not treated as Patients.Patient_ID.
    await compare('POS card number to patient card number', 'dbo', 'posdata', 'CardNo', 'dbo', 'Patient_Cards', 'Card_No');
    await compare('POS card_no to patient card number', 'dbo', 'posdata', 'card_no', 'dbo', 'Patient_Cards', 'Card_No');
    await compare('POS patient_id to patient primary key', 'dbo', 'posdata', 'patient_id', 'dbo', 'Patients', 'Patient_ID');

    // Payment-copy relationships and detail-table relationship signals.
    await compare('Copied receipt IDs to canonical payment receipts', 'dbo', 'patient_pmt_history_copy', 'Receipt_ID', 'dbo', 'Patient_Pmt_History', 'Receipt_ID');
    await compare('Copied payment patient IDs to Patients', 'dbo', 'patient_pmt_history_copy', 'Patient_ID', 'dbo', 'Patients', 'Patient_ID');
    await compare('Copied payment attendance IDs to Attendance', 'dbo', 'patient_pmt_history_copy', 'attendance_id', 'dbo', 'Attendance', 'Attendance_ID');
    await compare('Payment detail receipt IDs to canonical payment receipts', 'dbo', 'patient_pmt_history_details', 'receipt_id', 'dbo', 'Patient_Pmt_History', 'Receipt_ID');
    await compare('Payment detail receipt IDs to copied receipt IDs', 'dbo', 'patient_pmt_history_details', 'receipt_id', 'dbo', 'patient_pmt_history_copy', 'Receipt_ID');

    const report = {
      generatedAt: new Date().toISOString(),
      source: { server: required('LEGACY_SQLSERVER_SERVER'), database: required('LEGACY_SQLSERVER_DATABASE') },
      mode: 'read-only aggregate identity and payment-link profiling',
      privacy: 'Only aggregate counts and table/column names are written. No patient identifiers, names, contact details, clinical text, payment descriptions or transaction amounts are exported.',
      interpretation: 'Matches are candidate linkage signals only. They do not prove patient identity, receipt equivalence, payment allocation or permission to import.',
      summary: {
        comparisonsRun: metrics.length,
        comparisonsSkipped: skipped.length,
        comparisonsWithMatches: metrics.filter(x => x.matchingDistinctValues > 0).length,
        comparisonsWithDuplicateSourceValues: metrics.filter(x => x.duplicateGroups > 0).length,
      },
      comparisons: metrics,
      skipped,
    };

    const outputDir = path.resolve(process.cwd(), 'tmp');
    await mkdir(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const jsonPath = path.join(outputDir, 'legacy-identity-payment-profile-' + stamp + '.json');
    const mdPath = path.join(outputDir, 'legacy-identity-payment-profile-' + stamp + '.md');
    await writeFile(jsonPath, JSON.stringify(report, null, 2), 'utf8');
    const lines = [
      '# Legacy identity and payment-link profile', '',
      '- Source: ' + report.source.server + '/' + report.source.database,
      '- Generated: ' + report.generatedAt,
      '- Mode: read-only aggregate profiling',
      '- Interpretation: candidate matches are not proof of identity or financial allocation.', '',
      '## Summary', '',
      ...Object.entries(report.summary).map(([key, value]) => '- ' + key + ': ' + value), '',
      '## Candidate comparisons', '',
      '| Comparison | Source rows | Nonblank | Distinct | Duplicate groups | Matching rows | Matching distinct |',
      '|---|---:|---:|---:|---:|---:|---:|',
      ...metrics.map(x => `| ${x.label} | ${x.sourceRows} | ${x.nonBlankRows} | ${x.distinctValues} | ${x.duplicateGroups} | ${x.matchingRows} | ${x.matchingDistinctValues} |`),
      '',
      ...(skipped.length ? ['## Skipped comparisons', '', ...skipped.map(x => '- ' + x.label + ': ' + x.reason), ''] : []),
      '## Safety', '',
      '- No source or Veridian operational records were changed.',
      '- No raw patient, clinical or payment values were exported.',
      '- Duplicate counts refer to repeated nonblank source keys; they require review before any mapping.',
      '- Receipt overlap does not establish that copied payment rows are the canonical payment records.',
      '- This report does not create mappings or perform imports.', '',
    ];
    await writeFile(mdPath, lines.join('\n'), 'utf8');
    console.log('LEGACY IDENTITY / PAYMENT PROFILE COMPLETE');
    console.log('Comparisons: ' + metrics.length + '; skipped: ' + skipped.length);
    console.log('Markdown report: ' + path.relative(process.cwd(), mdPath));
    console.log('JSON report: ' + path.relative(process.cwd(), jsonPath));
    console.log('READ-ONLY: no source or operational Veridian records were modified.');
  } finally {
    await pool.close();
  }
}

main().catch(error => {
  console.error('Legacy identity/payment profiling failed:', error);
  process.exitCode = 1;
});
