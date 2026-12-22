import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sql from 'mssql';

type Comparison = {
  name: string; sourceTable: string; sourceColumn: string; targetTable: string; targetColumn: string;
  targetJoin?: string; targetIdentity?: string; interpretation: string;
};
const q = (v: string) => '[' + v.replace(/]/g, ']]') + ']';
const table = (v: string) => '[dbo].' + q(v);
const required = (k: string) => { const v = process.env[k]; if (!v) throw new Error('Missing required environment variable: ' + k); return v; };
const n = (v: unknown) => v == null ? 0 : Number(v);

const comparisons: Comparison[] = [
  { name: 'POS Patid to HamsPatientInfo.NewOPDID', sourceTable: 'posdata', sourceColumn: 'Patid', targetTable: 'HamsPatientInfo', targetColumn: 'NewOPDID', interpretation: 'Potential POS-to-HAMS identifier; confirm semantics before linking.' },
  { name: 'POS Patid to HamsPatientInfo.OldOPDID', sourceTable: 'posdata', sourceColumn: 'Patid', targetTable: 'HamsPatientInfo', targetColumn: 'OldOPDID', interpretation: 'Potential legacy identifier; old identifiers may be reused or superseded.' },
  { name: 'POS Patid to HamsPatientsInfo.OPDNo', sourceTable: 'posdata', sourceColumn: 'Patid', targetTable: 'HamsPatientsInfo', targetColumn: 'OPDNo', interpretation: 'Potential POS-to-HAMS OPD number; confirm semantics before linking.' },
  ...(['CardNo', 'card_no', 'MemNum'] as const).flatMap(sourceColumn =>
    (['Card_No', 'card_serial_no'] as const).map(targetColumn => ({
      name: 'POS ' + sourceColumn + ' to Patient_Cards.' + targetColumn, sourceTable: 'posdata', sourceColumn,
      targetTable: 'Patient_Cards', targetColumn,
      targetJoin: 'INNER JOIN ' + table('Patients') + ' p ON p.[Patient_ID] = t.[Patient_ID]',
      targetIdentity: 't.[Patient_ID]',
      interpretation: 'Card candidate only; ownership and active dates require review.',
    })),
  ),
  ...(['mobile_no'] as const).flatMap(sourceColumn =>
    ([
      { table: 'Patients', column: 'Mobile_No' },
      { table: 'HamsPatientInfo', column: 'CellPhoneNo' },
      { table: 'HamsPatientsInfo', column: 'CellPhoneNo' },
    ] as const).map(target => ({
      name: 'POS ' + sourceColumn + ' to ' + target.table + '.' + target.column,
      sourceTable: 'posdata', sourceColumn, targetTable: target.table, targetColumn: target.column,
      interpretation: 'Supporting contact comparison only; phone numbers are not unique patient identifiers.',
    })),
  ),
];

async function main() {
  const pool = await sql.connect({
    server: required('LEGACY_SQLSERVER_SERVER'), port: Number(process.env.LEGACY_SQLSERVER_PORT || 1433),
    user: required('LEGACY_SQLSERVER_USER'), password: required('LEGACY_SQLSERVER_PASSWORD'),
    database: required('LEGACY_SQLSERVER_DATABASE'),
    options: { encrypt: (process.env.LEGACY_SQLSERVER_ENCRYPT || 'false').toLowerCase() === 'true',
      trustServerCertificate: (process.env.LEGACY_SQLSERVER_TRUST_CERT || 'true').toLowerCase() === 'true' },
    connectionTimeout: 30000, requestTimeout: 600000,
  });
  try {
    console.log('READ-ONLY LEGACY POS SECONDARY IDENTIFIER INVESTIGATION');
    console.log('Aggregate counts only. No patient, card, phone or transaction values are exported.');
    const results: Array<Record<string, string | number>> = [];
    for (let i = 0; i < comparisons.length; i += 1) {
      const item = comparisons[i];
      console.log('[' + (i + 1) + '/' + comparisons.length + '] ' + item.name);
      const se = "NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), s." + q(item.sourceColumn) + "))), N'') COLLATE DATABASE_DEFAULT";
      const te = "NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), t." + q(item.targetColumn) + "))), N'') COLLATE DATABASE_DEFAULT";
      const identity = item.targetIdentity ? ', COUNT(DISTINCT ' + item.targetIdentity + ') AS target_identity_count' : '';
      const ownerMetric = item.targetIdentity ? ', (SELECT COUNT_BIG(*) FROM target_values WHERE match_key IS NOT NULL AND target_identity_count > 1) AS target_keys_with_multiple_patient_owners' : '';
      const query = [
        'SET NOCOUNT ON;',
        'WITH source_values AS (SELECT ' + se + ' AS match_key, COUNT_BIG(*) AS source_rows FROM ' + table(item.sourceTable) + ' s GROUP BY ' + se + '),',
        'target_values AS (SELECT ' + te + ' AS match_key, COUNT_BIG(*) AS target_rows' + identity + ' FROM ' + table(item.targetTable) + ' t ' + (item.targetJoin || '') + ' GROUP BY ' + te + ')',
        'SELECT',
        '(SELECT COUNT_BIG(*) FROM ' + table(item.sourceTable) + ') AS source_rows,',
        '(SELECT COUNT_BIG(*) FROM source_values WHERE match_key IS NOT NULL) AS source_distinct_nonblank,',
        '(SELECT COUNT_BIG(*) FROM source_values WHERE match_key IS NOT NULL AND source_rows > 1) AS source_duplicate_groups,',
        '(SELECT COALESCE(SUM(source_rows), 0) FROM source_values sv WHERE match_key IS NOT NULL AND EXISTS (SELECT 1 FROM target_values tv WHERE tv.match_key = sv.match_key)) AS matched_source_rows,',
        '(SELECT COUNT_BIG(*) FROM source_values sv WHERE match_key IS NOT NULL AND EXISTS (SELECT 1 FROM target_values tv WHERE tv.match_key = sv.match_key)) AS matched_distinct_source_values,',
        '(SELECT COALESCE(SUM(source_rows), 0) FROM source_values sv WHERE match_key IS NOT NULL AND EXISTS (SELECT 1 FROM target_values tv WHERE tv.match_key = sv.match_key AND tv.target_rows > 1)) AS source_rows_with_multiple_target_rows,',
        '(SELECT COUNT_BIG(*) FROM target_values WHERE match_key IS NOT NULL) AS target_distinct_nonblank,',
        '(SELECT COUNT_BIG(*) FROM target_values WHERE match_key IS NOT NULL AND target_rows > 1) AS target_duplicate_groups' + ownerMetric + ';',
      ].join('\n');
      const result = await pool.request().query(query);
      const row = result.recordset[0] || {};
      results.push({
        comparison: item.name, sourceRows: n(row.source_rows), sourceDistinctNonblank: n(row.source_distinct_nonblank),
        sourceDuplicateGroups: n(row.source_duplicate_groups), matchedSourceRows: n(row.matched_source_rows),
        matchedDistinctSourceValues: n(row.matched_distinct_source_values),
        sourceRowsWithMultipleTargetRows: n(row.source_rows_with_multiple_target_rows),
        targetDistinctNonblank: n(row.target_distinct_nonblank), targetDuplicateGroups: n(row.target_duplicate_groups),
        ...(row.target_keys_with_multiple_patient_owners == null ? {} : { targetKeysWithMultiplePatientOwners: n(row.target_keys_with_multiple_patient_owners) }),
        interpretation: item.interpretation,
      });
    }
    const report = {
      generatedAt: new Date().toISOString(), source: required('LEGACY_SQLSERVER_SERVER') + '/' + required('LEGACY_SQLSERVER_DATABASE'),
      mode: 'read-only aggregate investigation',
      privacy: 'Only aggregate counts and comparison labels are exported. No patient, identifier, card, phone or transaction values are exported.',
      comparisonsRun: results.length, comparisons: results,
      safety: [
        'No patient crosswalks or mappings are created.',
        'No approximate or fuzzy matching is performed.',
        'Card and contact matches are candidates for human review, not proof of identity.',
        'Phone numbers are supporting evidence only and must never be used alone to link patients.',
        'Patient_Cards comparisons report multiple patient owners for a matching card value where applicable.',
        'No source or Veridian operational records are modified.',
      ],
    };
    const outputDir = path.resolve(process.cwd(), 'tmp');
    await mkdir(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const jsonPath = path.join(outputDir, 'legacy-pos-secondary-identifiers-' + stamp + '.json');
    const mdPath = path.join(outputDir, 'legacy-pos-secondary-identifiers-' + stamp + '.md');
    await writeFile(jsonPath, JSON.stringify(report, null, 2), 'utf8');
    const lines = [
      '# Legacy POS secondary identifier investigation', '',
      '- Source: ' + report.source, '- Generated: ' + report.generatedAt,
      '- Mode: read-only aggregate investigation', '- Privacy: no raw patient or transaction values exported.',
      '- Comparisons run: ' + report.comparisonsRun, '',
      '| Comparison | Source rows | Distinct source values | Duplicate source groups | Matched source rows | Matched distinct values | Source rows with multiple target rows | Target duplicate groups |',
      '|---|---:|---:|---:|---:|---:|---:|---:|',
      ...results.map(r => '| ' + r.comparison + ' | ' + r.sourceRows + ' | ' + r.sourceDistinctNonblank + ' | ' + r.sourceDuplicateGroups + ' | ' + r.matchedSourceRows + ' | ' + r.matchedDistinctSourceValues + ' | ' + r.sourceRowsWithMultipleTargetRows + ' | ' + r.targetDuplicateGroups + ' |'),
      '', '## Interpretation and safety', '', ...report.safety.map(v => '- ' + v), '',
      '## Comparison notes', '', ...results.map(r => '- **' + r.comparison + ':** ' + r.interpretation), '',
    ];
    await writeFile(mdPath, lines.join('\n'), 'utf8');
    console.log('LEGACY POS SECONDARY IDENTIFIER INVESTIGATION COMPLETE');
    console.log('Markdown report: ' + path.relative(process.cwd(), mdPath));
    console.log('JSON report: ' + path.relative(process.cwd(), jsonPath));
    console.log('READ-ONLY: no source or operational Veridian records were modified.');
  } finally { await pool.close(); }
}
main().catch(error => { console.error('Legacy POS secondary identifier investigation failed:', error); process.exitCode = 1; });
