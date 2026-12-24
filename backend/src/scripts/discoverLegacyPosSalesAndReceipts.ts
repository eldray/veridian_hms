import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sql from 'mssql';

const required = (key: string): string => {
  const value = process.env[key];
  if (!value) throw new Error('Missing required environment variable: ' + key);
  return value;
};
const n = (value: unknown): number => value == null ? 0 : Number(value);
const quote = (value: string): string => '[' + value.replace(/]/g, ']]') + ']';

type ColumnInfo = {
  schema: string; table: string; column: string; dataType: string;
  maxLength: number; precision: number; scale: number; isNullable: boolean;
};
type TableInfo = { schema: string; table: string; approximateRows: number; columns: ColumnInfo[] };

const relevantTable = /(pos|sale|sales|receipt|payment|pmt|transaction|trans|invoice|bill|drug|medicine|medication|pharm|stock|dispens|cash)/i;
const strongTransactionColumn = /(receipt|trans|payment|pmt|sale|invoice|bill|reference|amount|total|item|drug|medicine|medication|product|qty|quantity|price|cash|tender|dispens)/i;
const transactionColumn = /(receipt|trans|payment|pmt|sale|invoice|bill|reference|amount|total|date|time|status|item|drug|medicine|medication|product|qty|quantity|price|cost|discount|tax|cash|tender|change|balance|batch|stock)/i;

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

  try {
    console.log('READ-ONLY LEGACY POS SALES / RECEIPT DISCOVERY');
    console.log('Discovering sales, receipt, payment, medicine and stock tables. No raw records are exported.');

    const metadata = await pool.request().query<ColumnInfo & { approximateRows: string | number }>(`
      SELECT
        s.name AS [schema], t.name AS [table], c.name AS [column],
        ty.name AS dataType, c.max_length AS maxLength,
        c.precision, c.scale, c.is_nullable AS isNullable,
        COALESCE(row_counts.approximateRows, 0) AS approximateRows
      FROM sys.tables t
      INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
      INNER JOIN sys.columns c ON c.object_id = t.object_id
      INNER JOIN sys.types ty ON ty.user_type_id = c.user_type_id
      LEFT JOIN (
        SELECT object_id, SUM(row_count) AS approximateRows
        FROM sys.dm_db_partition_stats
        WHERE index_id IN (0, 1)
        GROUP BY object_id
      ) row_counts ON row_counts.object_id = t.object_id
      WHERE t.is_ms_shipped = 0
      ORDER BY s.name, t.name, c.column_id;
    `);

    const grouped = new Map<string, TableInfo>();
    for (const row of metadata.recordset) {
      const key = row.schema + '.' + row.table;
      let item = grouped.get(key);
      if (!item) {
        item = { schema: row.schema, table: row.table, approximateRows: n(row.approximateRows), columns: [] };
        grouped.set(key, item);
      }
      item.columns.push({
        schema: row.schema, table: row.table, column: row.column, dataType: row.dataType,
        maxLength: n(row.maxLength), precision: n(row.precision), scale: n(row.scale), isNullable: Boolean(row.isNullable),
      });
    }

    const candidates = [...grouped.values()].filter(item =>
      relevantTable.test(item.table) || item.columns.filter(column => strongTransactionColumn.test(column.column)).length >= 2,
    );

    console.log('Candidate tables found: ' + candidates.length + '. Collecting aggregate profiles...');
    const profiles: Array<Record<string, unknown>> = [];

    for (let i = 0; i < candidates.length; i += 1) {
      const item = candidates[i];
      const fullName = quote(item.schema) + '.' + quote(item.table);
      const columns = item.columns.filter(column => transactionColumn.test(column.column));
      const numericColumns = columns.filter(column => /^(tinyint|smallint|int|bigint|decimal|numeric|money|smallmoney|float|real)$/i.test(column.dataType));
      const dateColumns = columns.filter(column => /^(date|datetime|datetime2|smalldatetime|time|datetimeoffset)$/i.test(column.dataType));
      const keyColumns = columns.filter(column => /(receipt|trans|payment|pmt|sale|invoice|bill|reference)/i.test(column.column));
      const aggregateExpressions = [
        ...numericColumns.map(column =>
          'SUM(CONVERT(decimal(38, 4), ' + quote(column.column) + ')) AS ' + quote('sum_' + column.column),
        ),
        ...dateColumns.map(column =>
          'MIN(CONVERT(datetime2, ' + quote(column.column) + ')) AS ' + quote('min_' + column.column) +
          ', MAX(CONVERT(datetime2, ' + quote(column.column) + ')) AS ' + quote('max_' + column.column),
        ),
        ...keyColumns.map(column =>
          "COUNT_BIG(DISTINCT NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), " + quote(column.column) + "))), N'')) AS " + quote('distinct_' + column.column) +
          ", SUM(CASE WHEN NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(256), " + quote(column.column) + "))), N'') IS NULL THEN 1 ELSE 0 END) AS " + quote('blank_' + column.column),
        ),
      ];
      let aggregates: Record<string, unknown> = {};
      let aggregateStatus = 'complete';
      console.log('Profiling [' + (i + 1) + '/' + candidates.length + '] ' + item.schema + '.' + item.table + ' (' + item.approximateRows + ' approx rows)');
      try {
        if (aggregateExpressions.length) {
          const result = await pool.request().query<any>(
            'SELECT COUNT_BIG(*) AS [rowCount], ' + aggregateExpressions.join(', ') + ' FROM ' + fullName + ';',
          );
          const row = result.recordset[0] || {};
          aggregates = Object.fromEntries(Object.entries(row).map(([key, value]) => [
            key,
            value instanceof Date ? value.toISOString() : typeof value === 'bigint' ? value.toString() : value,
          ]));
        } else {
          const result = await pool.request().query<any>('SELECT COUNT_BIG(*) AS [rowCount] FROM ' + fullName + ';');
          aggregates = { rowCount: result.recordset[0]?.rowCount ?? 0 };
        }
      } catch (error) {
        aggregateStatus = error instanceof Error ? error.message : String(error);
        console.warn('Aggregate profile skipped for ' + item.schema + '.' + item.table + ': ' + aggregateStatus);
      }
      profiles.push({
        schema: item.schema, table: item.table, approximateRows: item.approximateRows,
        columns: item.columns.map(column => ({
          name: column.column, dataType: column.dataType, maxLength: column.maxLength,
          precision: column.precision, scale: column.scale, nullable: column.isNullable,
        })),
        aggregates, aggregateStatus,
      });
      console.log('Completed [' + (i + 1) + '/' + candidates.length + '] ' + item.schema + '.' + item.table + ' (' + aggregateStatus + ')');
    }

    const foreignKeys = await pool.request().query<any>(`
      SELECT
        OBJECT_SCHEMA_NAME(fk.parent_object_id) AS parentSchema,
        OBJECT_NAME(fk.parent_object_id) AS parentTable,
        pc.name AS parentColumn,
        OBJECT_SCHEMA_NAME(fk.referenced_object_id) AS referencedSchema,
        OBJECT_NAME(fk.referenced_object_id) AS referencedTable,
        rc.name AS referencedColumn,
        fk.name AS constraintName
      FROM sys.foreign_keys fk
      INNER JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
      INNER JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
      INNER JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
      ORDER BY parentSchema, parentTable, constraintName;
    `);
    const candidateNames = new Set(candidates.map(item => item.schema + '.' + item.table));
    const relationships = foreignKeys.recordset.filter(row =>
      candidateNames.has(row.parentSchema + '.' + row.parentTable) ||
      candidateNames.has(row.referencedSchema + '.' + row.referencedTable),
    ).map(row => ({
      from: row.parentSchema + '.' + row.parentTable + '.' + row.parentColumn,
      to: row.referencedSchema + '.' + row.referencedTable + '.' + row.referencedColumn,
      constraint: row.constraintName,
    }));

    const report = {
      generatedAt: new Date().toISOString(),
      source: required('LEGACY_SQLSERVER_SERVER') + '/' + required('LEGACY_SQLSERVER_DATABASE'),
      mode: 'read-only POS sales, receipt and payment discovery',
      privacy: 'No raw patient, medicine, receipt, payment or transaction values are exported. Only schema metadata and aggregate counts/totals/date ranges are included.',
      candidateTableCount: profiles.length,
      candidateTables: profiles,
      foreignKeyRelationships: relationships,
      interpretation: [
        'Candidate tables are identified by table and column names; their actual business purpose must be confirmed from the reported schema before importing.',
        'Receipt/payment identifiers are profiled as distinct and blank counts; no receipt rows are linked or altered.',
        'Numeric totals are raw column sums and may include line-level repetitions, voids, reversals or non-currency quantities; they are not yet certified sales totals.',
        'Date ranges are aggregate boundaries only.',
        'No patient identity matching is performed.',
        'No source or Veridian operational records are modified.',
      ],
    };

    const outputDir = path.resolve(process.cwd(), 'tmp');
    await mkdir(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const jsonPath = path.join(outputDir, 'legacy-pos-sales-receipts-discovery-' + stamp + '.json');
    const mdPath = path.join(outputDir, 'legacy-pos-sales-receipts-discovery-' + stamp + '.md');
    await writeFile(jsonPath, JSON.stringify(report, null, 2), 'utf8');

    const lines = [
      '# Legacy POS sales and receipt discovery', '',
      '- Source: ' + report.source, '- Generated: ' + report.generatedAt,
      '- Mode: read-only aggregate discovery', '- Candidate tables: ' + report.candidateTableCount,
      '- Privacy: no raw patient, medicine, receipt, payment or transaction values exported.', '',
      '## Candidate table profiles', '',
      ...profiles.flatMap(profile => [
        '### ' + profile.schema + '.' + profile.table,
        '- Approximate rows: ' + profile.approximateRows,
        '- Aggregates: ' + JSON.stringify(profile.aggregates),
        '- Columns: ' + (profile.columns as Array<{ name: string; dataType: string }>).map(column => column.name + ' (' + column.dataType + ')').join(', '),
        '',
      ]),
      '## Foreign-key relationships', '',
      ...(relationships.length
        ? relationships.map(item => '- ' + item.from + ' → ' + item.to + ' (' + item.constraint + ')')
        : ['- No declared foreign-key relationships involving candidate tables.']),
      '', '## Interpretation and safety', '', ...report.interpretation.map(item => '- ' + item),
      '- No source or Veridian operational records were changed.', '',
    ];
    await writeFile(mdPath, lines.join('\n'), 'utf8');

    console.log('LEGACY POS SALES / RECEIPT DISCOVERY COMPLETE');
    console.log('Markdown report: ' + path.relative(process.cwd(), mdPath));
    console.log('JSON report: ' + path.relative(process.cwd(), jsonPath));
    console.log('READ-ONLY: no source or Veridian operational records were modified.');
  } finally {
    await pool.close();
  }
}

main().catch(error => {
  console.error('Legacy POS sales/receipt discovery failed:', error);
  process.exitCode = 1;
});
