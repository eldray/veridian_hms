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
const n = (value: unknown) => value == null ? 0 : Number(value);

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
    console.log('READ-ONLY UNMATCHED POS IDENTITY INVESTIGATION');
    console.log('Aggregate counts and schema column names only. No identifiers or patient values are exported.');
    console.log('[1/3] Materializing patient folder keys and POS folder references in tempdb...');

    const linkage = await pool.request().query<any>(`
      SET NOCOUNT ON;
      IF OBJECT_ID('tempdb..#patient_folder_keys') IS NOT NULL DROP TABLE #patient_folder_keys;
      IF OBJECT_ID('tempdb..#pos_identity') IS NOT NULL DROP TABLE #pos_identity;

      SELECT
        NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [Folder_No]))), N'') COLLATE DATABASE_DEFAULT AS folder_key,
        COUNT_BIG(*) AS patient_rows
      INTO #patient_folder_keys
      FROM ${table('Patients')}
      GROUP BY NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [Folder_No]))), N'')
      OPTION (RECOMPILE);
      CREATE CLUSTERED INDEX IX_patient_folder_keys ON #patient_folder_keys(folder_key);

      SELECT
        NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [folder_no]))), N'') COLLATE DATABASE_DEFAULT AS folder_no_key,
        NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), [FolderNum]))), N'') COLLATE DATABASE_DEFAULT AS folder_num_key
      INTO #pos_identity
      FROM ${table('posdata')}
      OPTION (RECOMPILE);

      SELECT
        COUNT_BIG(*) AS pos_rows,
        SUM(CASE WHEN p.folder_no_key IS NULL THEN 1 ELSE 0 END) AS folder_no_blank_rows,
        SUM(CASE WHEN p.folder_num_key IS NULL THEN 1 ELSE 0 END) AS folder_num_blank_rows,
        SUM(CASE WHEN p.folder_no_key IS NOT NULL AND f.patient_rows IS NOT NULL THEN 1 ELSE 0 END) AS folder_no_matched_rows,
        SUM(CASE WHEN p.folder_num_key IS NOT NULL AND a.patient_rows IS NOT NULL THEN 1 ELSE 0 END) AS folder_num_matched_rows,
        SUM(CASE WHEN p.folder_no_key IS NOT NULL AND f.patient_rows > 1 THEN 1 ELSE 0 END) AS folder_no_ambiguous_patient_rows,
        SUM(CASE WHEN p.folder_num_key IS NOT NULL AND a.patient_rows > 1 THEN 1 ELSE 0 END) AS folder_num_ambiguous_patient_rows,
        SUM(CASE WHEN p.folder_no_key = p.folder_num_key AND p.folder_no_key IS NOT NULL THEN 1 ELSE 0 END) AS equal_nonblank_folder_fields,
        SUM(CASE WHEN p.folder_no_key IS NOT NULL AND p.folder_num_key IS NOT NULL AND p.folder_no_key <> p.folder_num_key THEN 1 ELSE 0 END) AS different_nonblank_folder_fields,
        SUM(CASE WHEN f.patient_rows IS NOT NULL AND a.patient_rows IS NOT NULL AND p.folder_no_key = p.folder_num_key THEN 1 ELSE 0 END) AS both_fields_match_same_patient_folder,
        SUM(CASE WHEN f.patient_rows IS NOT NULL AND a.patient_rows IS NOT NULL AND p.folder_no_key <> p.folder_num_key THEN 1 ELSE 0 END) AS both_fields_match_different_patient_folders,
        SUM(CASE WHEN f.patient_rows IS NOT NULL AND a.patient_rows IS NULL THEN 1 ELSE 0 END) AS folder_no_only_match,
        SUM(CASE WHEN f.patient_rows IS NULL AND a.patient_rows IS NOT NULL THEN 1 ELSE 0 END) AS folder_num_only_match,
        SUM(CASE WHEN f.patient_rows IS NULL AND a.patient_rows IS NULL THEN 1 ELSE 0 END) AS neither_field_matches_patient_folder
      FROM #pos_identity p
      LEFT JOIN #patient_folder_keys f ON f.folder_key = p.folder_no_key
      LEFT JOIN #patient_folder_keys a ON a.folder_key = p.folder_num_key;

      SELECT
        (SELECT COUNT_BIG(*) FROM #patient_folder_keys WHERE folder_key IS NOT NULL) AS patient_folder_distinct_keys,
        (SELECT COUNT_BIG(*) FROM #patient_folder_keys WHERE folder_key IS NOT NULL AND patient_rows > 1) AS patient_folder_duplicate_groups;

      DROP TABLE #pos_identity;
      DROP TABLE #patient_folder_keys;
    `);

    console.log('[2/3] Reading available identity-related column names...');
    const columns = await pool.request().query<any>(`
      SELECT
        s.name AS schema_name,
        t.name AS table_name,
        c.name AS column_name,
        ty.name AS data_type
      FROM sys.tables t
      INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
      INNER JOIN sys.columns c ON c.object_id = t.object_id
      INNER JOIN sys.types ty ON ty.user_type_id = c.user_type_id
      WHERE s.name = N'dbo'
        AND t.name IN (N'posdata', N'Patients', N'Patient_Cards', N'TempBal', N'HamsPatientInfo', N'HamsPatientsInfo')
      ORDER BY t.name, c.column_id;
    `);

    console.log('[3/3] Preparing aggregate report...');
    const counts = Object.fromEntries(Object.entries((linkage as any).recordsets[0][0] || {}).map(([key, value]) => [key, n(value)]));
    const patientKeyStats = Object.fromEntries(Object.entries((linkage as any).recordsets[1][0] || {}).map(([key, value]) => [key, n(value)]));
    const identityColumns = columns.recordset.map(row => ({
      table: String(row.table_name),
      column: String(row.column_name),
      dataType: String(row.data_type),
    }));

    const report = {
      generatedAt: new Date().toISOString(),
      source: required('LEGACY_SQLSERVER_SERVER') + '/' + required('LEGACY_SQLSERVER_DATABASE'),
      mode: 'read-only aggregate investigation',
      privacy: 'Only aggregate counts and schema column names are exported. No patient, folder, card, POS or transaction values are exported.',
      patientFolderStats: patientKeyStats,
      posFolderLinkage: counts,
      identityRelatedSchemaColumns: identityColumns,
      interpretation: [
        'folder_no is the cleaner direct candidate from the earlier profile because its POS values had no duplicate source groups and matched 16,057 rows.',
        'FolderNum has duplicate source values and must not be treated as interchangeable with folder_no.',
        'Rows where both fields match different patient folders are identity conflicts and must not be auto-linked.',
        'Rows where neither field matches remain unresolved; no approximate or fuzzy patient matching is attempted.',
        'Schema column names are included to identify additional candidate fields for a later reviewed audit, not to imply that similarly named fields share identity semantics.',
        'This script does not create mappings, update records, allocate payments or import data.',
      ],
    };

    const outputDir = path.resolve(process.cwd(), 'tmp');
    await mkdir(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const jsonPath = path.join(outputDir, 'legacy-unmatched-pos-identity-' + stamp + '.json');
    const mdPath = path.join(outputDir, 'legacy-unmatched-pos-identity-' + stamp + '.md');
    await writeFile(jsonPath, JSON.stringify(report, null, 2), 'utf8');

    const lines = [
      '# Legacy unmatched POS identity investigation', '',
      '- Source: ' + report.source,
      '- Generated: ' + report.generatedAt,
      '- Mode: read-only aggregate investigation',
      '- Privacy: no raw patient or transaction values exported.', '',
      '## Patient folder key statistics', '',
      ...Object.entries(report.patientFolderStats).map(([key, value]) => '- ' + key + ': ' + value), '',
      '## POS folder linkage counts', '',
      ...Object.entries(report.posFolderLinkage).map(([key, value]) => '- ' + key + ': ' + value), '',
      '## Identity-related source columns', '',
      '| Table | Column | Data type |',
      '|---|---|---|',
      ...report.identityRelatedSchemaColumns.map(item => '| ' + item.table + ' | ' + item.column + ' | ' + item.dataType + ' |'),
      '',
      '## Interpretation and safety', '',
      ...report.interpretation.map(item => '- ' + item),
      '- No source or Veridian operational records were changed.', '',
    ];
    await writeFile(mdPath, lines.join('\n'), 'utf8');

    console.log('LEGACY UNMATCHED POS IDENTITY INVESTIGATION COMPLETE');
    console.log('Markdown report: ' + path.relative(process.cwd(), mdPath));
    console.log('JSON report: ' + path.relative(process.cwd(), jsonPath));
    console.log('READ-ONLY: no source or operational Veridian records were modified.');
  } finally {
    await pool.close();
  }
}

main().catch(error => {
  console.error('Legacy unmatched POS identity investigation failed:', error);
  process.exitCode = 1;
});
