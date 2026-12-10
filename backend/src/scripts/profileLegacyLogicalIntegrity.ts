import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sql from 'mssql';

type Column = { schemaName: string; tableName: string; columnName: string; dataType: string };
const q = (v: string) => '[' + v.replace(/]/g, ']]') + ']';
const table = (s: string, t: string) => q(s) + '.' + q(t);
const key = (s: string, t: string) => s + '.' + t;
const num = (v: string | number | bigint | null | undefined) => v == null ? 0 : Number(v);
function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error('Missing required environment variable: ' + name);
  return value;
}

async function main() {
  const schema = process.env.LEGACY_SQLSERVER_SCHEMA || null;
  const pool = await sql.connect({
    server: env('LEGACY_SQLSERVER_SERVER'),
    port: Number(process.env.LEGACY_SQLSERVER_PORT || 1433),
    user: env('LEGACY_SQLSERVER_USER'),
    password: env('LEGACY_SQLSERVER_PASSWORD'),
    database: env('LEGACY_SQLSERVER_DATABASE'),
    options: {
      encrypt: (process.env.LEGACY_SQLSERVER_ENCRYPT || 'false').toLowerCase() === 'true',
      trustServerCertificate: (process.env.LEGACY_SQLSERVER_TRUST_CERT || 'true').toLowerCase() === 'true',
    },
    connectionTimeout: 30000,
    requestTimeout: 180000,
  });

  try {
    const meta = <T>(query: string) =>
      pool.request().input('schema', sql.NVarChar(128), schema).query<T>(query);
    const result = await meta<Column>(
      'SELECT s.name AS schemaName, t.name AS tableName, c.name AS columnName, ty.name AS dataType ' +
      'FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id ' +
      'JOIN sys.columns c ON c.object_id=t.object_id JOIN sys.types ty ON ty.user_type_id=c.user_type_id ' +
      'WHERE t.is_ms_shipped=0 AND (@schema IS NULL OR s.name=@schema) ORDER BY s.name,t.name,c.column_id'
    );
    const columns = result.recordset;
    const byTable = new Map<string, Column[]>();
    for (const c of columns) {
      const k = key(c.schemaName, c.tableName);
      byTable.set(k, [...(byTable.get(k) || []), c]);
    }
    const primary = await meta<{ schemaName: string; tableName: string; columnName: string }>(
      'SELECT s.name AS schemaName,t.name AS tableName,c.name AS columnName ' +
      'FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id ' +
      'JOIN sys.indexes i ON i.object_id=t.object_id AND i.is_primary_key=1 ' +
      'JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id ' +
      'JOIN sys.columns c ON c.object_id=t.object_id AND c.column_id=ic.column_id ' +
      'WHERE t.is_ms_shipped=0 AND (@schema IS NULL OR s.name=@schema)'
    );
    const pk = new Set(primary.recordset.map(x => key(x.schemaName, x.tableName) + '.' + x.columnName.toLowerCase()));
    const parents = [
      { schema: 'dbo', table: 'Patients', column: 'Patient_ID', label: 'patient identity' },
      { schema: 'dbo', table: 'Attendance', column: 'Attendance_ID', label: 'attendance history' },
      { schema: 'dbo', table: 'Patient_Cards', column: 'Card_ID', label: 'patient card' },
    ];
    const relationships: Array<Record<string, unknown>> = [];
    for (const p of parents) {
      const parentId = key(p.schema, p.table);
      const parentCol = (byTable.get(parentId) || []).find(c => c.columnName.toLowerCase() === p.column.toLowerCase());
      if (!parentCol || !pk.has(parentId + '.' + p.column.toLowerCase())) {
        relationships.push({ parent: parentId + '.' + p.column, status: 'parent table/primary key not found' });
        continue;
      }
      const uniqueness = await pool.request().query<{ duplicateRows: string | number }>(
        'SELECT COUNT_BIG(*) - COUNT_BIG(DISTINCT ' + q(p.column) + ') AS duplicateRows FROM ' +
        table(p.schema, p.table)
      );
      const duplicateParentValues = num(uniqueness.recordset[0]?.duplicateRows);
      if (duplicateParentValues > 0) {
        relationships.push({
          parent: parentId + '.' + p.column,
          status: 'skipped: parent key column contains duplicate values',
          duplicateParentValues,
        });
        continue;
      }
      const children = columns.filter(c =>
        c.columnName.toLowerCase() === p.column.toLowerCase() &&
        key(c.schemaName, c.tableName) !== parentId &&
        c.dataType.toLowerCase() === parentCol.dataType.toLowerCase()
      );
      for (const child of children) {
        try {
          const r = await pool.request().query<{ child_rows: string | number; null_rows: string | number; orphan_rows: string | number }>(
            'SELECT COUNT_BIG(*) AS child_rows, ' +
            'COALESCE(SUM(x.is_null),0) AS null_rows, COALESCE(SUM(x.is_orphan),0) AS orphan_rows ' +
            'FROM (SELECT CASE WHEN c.' + q(child.columnName) +
            ' IS NULL THEN CONVERT(bigint,1) ELSE CONVERT(bigint,0) END AS is_null, ' +
            'CASE WHEN c.' + q(child.columnName) + ' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ' +
            table(p.schema, p.table) + ' p WHERE p.' + q(p.column) + '=c.' + q(child.columnName) +
            ') THEN CONVERT(bigint,1) ELSE CONVERT(bigint,0) END AS is_orphan FROM ' +
            table(child.schemaName, child.tableName) + ' c) x'
          );
          const row = r.recordset[0];
          relationships.push({
            relation: p.label, parent: parentId + '.' + p.column,
            child: key(child.schemaName, child.tableName) + '.' + child.columnName,
            childRows: num(row?.child_rows), nullRows: num(row?.null_rows), orphanRows: num(row?.orphan_rows),
            check: 'same-name candidate only; confirm semantics before migration',
          });
        } catch (error) {
          relationships.push({
            parent: parentId + '.' + p.column,
            child: key(child.schemaName, child.tableName) + '.' + child.columnName,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    const linkage = columns.filter(c => ['patient_id', 'attendance_id', 'card_id'].includes(c.columnName.toLowerCase()));
    const linkageNulls: Array<Record<string, unknown>> = [];
    for (const c of linkage) {
      const r = await pool.request().query<{ rows: string | number; nullRows: string | number }>(
        'SELECT COUNT_BIG(*) AS rows, COALESCE(SUM(CASE WHEN ' + q(c.columnName) +
        ' IS NULL THEN CONVERT(bigint,1) ELSE CONVERT(bigint,0) END),0) AS nullRows FROM ' +
        table(c.schemaName, c.tableName)
      );
      linkageNulls.push({ table: key(c.schemaName, c.tableName), column: c.columnName, rows: num(r.recordset[0]?.rows), nullRows: num(r.recordset[0]?.nullRows) });
    }

    const dates = columns.filter(c => ['date', 'datetime', 'datetime2', 'smalldatetime', 'datetimeoffset'].includes(c.dataType.toLowerCase()));
    const dateAnomalies: Array<Record<string, unknown>> = [];
    for (const c of dates) {
      try {
        const r = await pool.request().query<{ before1900: string | number; afterNextYear: string | number }>(
          'SELECT COALESCE(SUM(CASE WHEN ' + q(c.columnName) +
          ' < CONVERT(datetime,\'19000101\',112) THEN CONVERT(bigint,1) ELSE CONVERT(bigint,0) END),0) AS before1900, ' +
          'COALESCE(SUM(CASE WHEN ' + q(c.columnName) +
          ' > DATEADD(year,1,GETDATE()) THEN CONVERT(bigint,1) ELSE CONVERT(bigint,0) END),0) AS afterNextYear FROM ' +
          table(c.schemaName, c.tableName) + ' WHERE ' + q(c.columnName) + ' IS NOT NULL'
        );
        const before = num(r.recordset[0]?.before1900);
        const after = num(r.recordset[0]?.afterNextYear);
        if (before || after) dateAnomalies.push({ table: key(c.schemaName, c.tableName), column: c.columnName, before1900: before, afterNextYear: after });
      } catch (error) {
        dateAnomalies.push({ table: key(c.schemaName, c.tableName), column: c.columnName, error: error instanceof Error ? error.message : String(error) });
      }
    }

    const noPk = [...byTable.entries()].filter(([k]) => ![...pk].some(x => x.startsWith(k + '.'))).map(([k, cols]) => ({ table: k, columns: cols.length, duplicateCheck: 'deferred until composite key is reviewed' }));
    const report = {
      generatedAt: new Date().toISOString(),
      source: { server: env('LEGACY_SQLSERVER_SERVER'), database: env('LEGACY_SQLSERVER_DATABASE'), schema: schema || 'all user schemas' },
      mode: 'read-only aggregate logical-integrity profiling',
      privacy: 'Aggregate counts and schema metadata only; no patient-level, clinical or payment values are exported.',
      rules: {
        inferredLinks: 'Same-name candidates are not declared foreign keys and require semantic confirmation.',
        duplicates: 'No duplicate checks are guessed for tables without primary keys.',
        dates: 'Counts only for dates before 1900 or more than one year beyond the SQL Server clock; source values are never changed.',
      },
      summary: {
        tables: byTable.size, columns: columns.length, tablesWithoutPrimaryKey: noPk.length,
        relationshipCandidates: relationships.filter(x => x.child).length,
        relationshipsSuccessfullyChecked: relationships.filter(x => typeof x.childRows === 'number').length,
        relationshipsWithErrors: relationships.filter(x => Boolean(x.error)).length,
        candidatesWithOrphans: relationships.filter(x => typeof x.childRows === 'number' && Number(x.orphanRows) > 0).length,
        linkageColumns: linkageNulls.length, dateColumnsWithAnomalies: dateAnomalies.filter(x => Number(x.before1900) > 0 || Number(x.afterNextYear) > 0).length,
      },
      relationships, linkageNulls, dateAnomalies, tablesWithoutPrimaryKey: noPk,
    };
    const dir = path.resolve(process.cwd(), 'tmp');
    await mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const json = path.join(dir, 'legacy-logical-integrity-' + stamp + '.json');
    const md = path.join(dir, 'legacy-logical-integrity-' + stamp + '.md');
    await writeFile(json, JSON.stringify(report, null, 2), 'utf8');
    await writeFile(md, [
      '# Legacy SQL Server logical-integrity profile', '',
      '- Source: ' + report.source.server + '/' + report.source.database,
      '- Generated: ' + report.generatedAt,
      '- Mode: read-only aggregate profiling', '',
      '## Summary', '',
      ...Object.entries(report.summary).map(([k, v]) => '- ' + k + ': ' + v.toLocaleString('en-US')),
      '', '## Candidate relationships', '',
      '| Parent | Child | Rows | Nulls | Orphans | Status |',
      '|---|---|---:|---:|---:|---|',
      ...relationships.map(x => '| ' + String(x.parent || '') + ' | ' + String(x.child || '') + ' | ' + String(x.childRows ?? '') + ' | ' + String(x.nullRows ?? '') + ' | ' + String(x.orphanRows ?? '') + ' | ' + String(x.error || x.status || 'checked') + ' |'),
      '', '## Date anomalies', '',
      ...dateAnomalies.map(x => '- ' + String(x.table) + '.' + String(x.column) + ': before 1900=' + String(x.before1900 ?? 'error') + ', after next year=' + String(x.afterNextYear ?? 'error')),
      '', '## Tables without primary keys', '',
      ...noPk.map(x => '- ' + x.table + ': ' + x.columns + ' columns; composite-key review required.'),
      '', 'Same-name links are diagnostic candidates only. No source or operational Veridian records were modified.', '',
    ].join('\n'), 'utf8');

    console.log('LEGACY LOGICAL-INTEGRITY PROFILE COMPLETE');
    console.log('Tables: ' + report.summary.tables);
    console.log('Candidate relationships: ' + report.summary.relationshipCandidates);
    console.log('Tables without primary keys: ' + report.summary.tablesWithoutPrimaryKey);
    console.log('Date columns with anomalies: ' + report.summary.dateColumnsWithAnomalies);
    console.log('JSON report: ' + path.relative(process.cwd(), json));
    console.log('Markdown report: ' + path.relative(process.cwd(), md));
    console.log('READ-ONLY: no source or operational Veridian records were modified.');
  } finally {
    await pool.close();
  }
}
main().catch(error => {
  console.error('Legacy logical-integrity profiling failed:', error);
  process.exitCode = 1;
});
