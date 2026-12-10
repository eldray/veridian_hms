import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sql from 'mssql';

type TableRow = {
  schemaName: string;
  tableName: string;
  row_count: string | number;
};
type ColumnRow = {
  schemaName: string;
  tableName: string;
  ordinal: number;
  columnName: string;
  dataType: string;
  maxLength: number;
  precision: number;
  scale: number;
  isNullable: boolean;
  isIdentity: boolean;
  isComputed: boolean;
};
type KeyRow = { schemaName: string; tableName: string; columnName: string; keyOrdinal: number };
type ForeignKeyRow = {
  constraintName: string;
  fromSchema: string;
  fromTable: string;
  fromColumn: string;
  toSchema: string;
  toTable: string;
  toColumn: string;
  ordinal: number;
};

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}
function quoteIdentifier(value: string): string {
  return `[${value.replace(/]/g, ']]')}]`;
}
function classifyTable(name: string): string {
  const n = name.toLowerCase();
  if (/patient|client|person|nextofkin|relative/.test(n)) return 'patients_and_identity';
  if (/attendance|encounter|visit|consult|triage|vital|diagnos|medicalrecord|clinical/.test(n)) return 'attendances_and_clinical';
  if (/prescri|drug|medicin|pharmacy|dispens|stock|inventory|batch|supplier/.test(n)) return 'pharmacy_and_inventory';
  if (/lab|result|specimen|scan|radiolog|image|procedure|theatre|surgery/.test(n)) return 'diagnostics_and_procedures';
  if (/bill|invoice|payment|receipt|cash|claim|nhis|insurance|tariff|transaction|ledger/.test(n)) return 'billing_and_claims';
  if (/admission|ward|bed|discharge|nursing|maternity|antenatal|delivery|immuniz|family.?planning/.test(n)) return 'inpatient_and_specialty_care';
  if (/user|staff|employee|doctor|nurse|midwi|role|department/.test(n)) return 'users_and_organisation';
  if (/service|catalog|item|category|template/.test(n)) return 'catalogues_and_configuration';
  return 'other_review';
}

async function main() {
  const schemaFilter = process.env.LEGACY_SQLSERVER_SCHEMA;
  const database = required('LEGACY_SQLSERVER_DATABASE');
  const server = required('LEGACY_SQLSERVER_SERVER');
  const exactCounts = process.argv.includes('--exact-counts');
  const pool = await sql.connect({
    server,
    port: Number(process.env.LEGACY_SQLSERVER_PORT || 1433),
    user: required('LEGACY_SQLSERVER_USER'),
    password: required('LEGACY_SQLSERVER_PASSWORD'),
    database,
    options: {
      encrypt: (process.env.LEGACY_SQLSERVER_ENCRYPT || 'false').toLowerCase() === 'true',
      trustServerCertificate: (process.env.LEGACY_SQLSERVER_TRUST_CERT || 'true').toLowerCase() === 'true',
    },
    connectionTimeout: 30000,
    requestTimeout: 120000,
  });

  try {
    console.log(`READ-ONLY LEGACY DATABASE DISCOVERY: ${server}/${database}`);
    console.log('Collecting table structures, primary keys, foreign keys and row counts. No row contents are read.');
    const schemaPredicate = schemaFilter
      ? `AND s.name = N'${schemaFilter.replace(/'/g, "''")}'`
      : '';

    const tableResult = await pool.request().query<TableRow>(`
      SELECT s.name AS schemaName, t.name AS tableName,
        CONVERT(varchar(30), COALESCE(SUM(ps.row_count), 0)) AS row_count
      FROM sys.tables t
      INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
      LEFT JOIN sys.dm_db_partition_stats ps ON ps.object_id = t.object_id AND ps.index_id IN (0, 1)
      WHERE t.is_ms_shipped = 0 ${schemaPredicate}
      GROUP BY s.name, t.name
      ORDER BY s.name, t.name;
    `);
    const columnsResult = await pool.request().query<ColumnRow>(`
      SELECT s.name AS schemaName, t.name AS tableName, c.column_id AS ordinal,
        c.name AS columnName, ty.name AS dataType, c.max_length AS maxLength,
        c.precision, c.scale, c.is_nullable AS isNullable,
        c.is_identity AS isIdentity, c.is_computed AS isComputed
      FROM sys.tables t
      INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
      INNER JOIN sys.columns c ON c.object_id = t.object_id
      INNER JOIN sys.types ty ON ty.user_type_id = c.user_type_id
      WHERE t.is_ms_shipped = 0 ${schemaPredicate}
      ORDER BY s.name, t.name, c.column_id;
    `);
    const primaryKeysResult = await pool.request().query<KeyRow>(`
      SELECT s.name AS schemaName, t.name AS tableName, c.name AS columnName,
        ic.key_ordinal AS keyOrdinal
      FROM sys.tables t
      INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
      INNER JOIN sys.indexes i ON i.object_id = t.object_id AND i.is_primary_key = 1
      INNER JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
      INNER JOIN sys.columns c ON c.object_id = t.object_id AND c.column_id = ic.column_id
      WHERE t.is_ms_shipped = 0 ${schemaPredicate}
      ORDER BY s.name, t.name, ic.key_ordinal;
    `);
    const foreignKeysResult = await pool.request().query<ForeignKeyRow>(`
      SELECT fk.name AS constraintName,
        fs.name AS fromSchema, ft.name AS fromTable, fc.name AS fromColumn,
        ts.name AS toSchema, tt.name AS toTable, tc.name AS toColumn,
        fkc.constraint_column_id AS ordinal
      FROM sys.foreign_key_columns fkc
      INNER JOIN sys.foreign_keys fk ON fk.object_id = fkc.constraint_object_id
      INNER JOIN sys.tables ft ON ft.object_id = fkc.parent_object_id
      INNER JOIN sys.schemas fs ON fs.schema_id = ft.schema_id
      INNER JOIN sys.columns fc ON fc.object_id = ft.object_id AND fc.column_id = fkc.parent_column_id
      INNER JOIN sys.tables tt ON tt.object_id = fkc.referenced_object_id
      INNER JOIN sys.schemas ts ON ts.schema_id = tt.schema_id
      INNER JOIN sys.columns tc ON tc.object_id = tt.object_id AND tc.column_id = fkc.referenced_column_id
      WHERE ft.is_ms_shipped = 0 AND tt.is_ms_shipped = 0
        ${schemaFilter ? `AND fs.name = N'${schemaFilter.replace(/'/g, "''")}'` : ''}
      ORDER BY fs.name, ft.name, fk.name, fkc.constraint_column_id;
    `);

    const columnsByTable = new Map<string, ColumnRow[]>();
    for (const column of columnsResult.recordset) {
      const key = `${column.schemaName}.${column.tableName}`;
      columnsByTable.set(key, [...(columnsByTable.get(key) ?? []), column]);
    }
    const keysByTable = new Map<string, string[]>();
    for (const key of primaryKeysResult.recordset) {
      const id = `${key.schemaName}.${key.tableName}`;
      keysByTable.set(id, [...(keysByTable.get(id) ?? []), key.columnName]);
    }

    const tables = [];
    for (const table of tableResult.recordset) {
      const id = `${table.schemaName}.${table.tableName}`;
      let rowCount = Number(table.row_count);
      if (exactCounts) {
        const count = await pool.request().query<{ total: string | number }>(
          `SELECT COUNT_BIG(*) AS total FROM ${quoteIdentifier(table.schemaName)}.${quoteIdentifier(table.tableName)};`,
        );
        rowCount = Number(count.recordset[0].total);
      }
      const columns = columnsByTable.get(id) ?? [];
      const primaryKey = keysByTable.get(id) ?? [];
      tables.push({
        schema: table.schemaName,
        name: table.tableName,
        category: classifyTable(table.tableName),
        rowCount,
        primaryKey,
        hasPrimaryKey: primaryKey.length > 0,
        columns: columns.map(c => ({
          ordinal: c.ordinal,
          name: c.columnName,
          type: c.dataType,
          maxLength: c.maxLength,
          precision: c.precision,
          scale: c.scale,
          nullable: c.isNullable,
          identity: c.isIdentity,
          computed: c.isComputed,
        })),
        foreignKeys: foreignKeysResult.recordset
          .filter(fk => fk.fromSchema === table.schemaName && fk.fromTable === table.tableName)
          .map(fk => ({
            name: fk.constraintName,
            column: fk.fromColumn,
            references: `${fk.toSchema}.${fk.toTable}.${fk.toColumn}`,
            ordinal: fk.ordinal,
          })),
      });
    }

    const summary = tables.reduce<Record<string, { tables: number; rows: number }>>((acc, table) => {
      const item = acc[table.category] ?? { tables: 0, rows: 0 };
      item.tables += 1;
      item.rows += table.rowCount;
      acc[table.category] = item;
      return acc;
    }, {});
    const report = {
      generatedAt: new Date().toISOString(),
      source: { server, database, schema: schemaFilter ?? 'all user schemas' },
      exactCounts,
      safety: 'Metadata only. No patient names, clinical values, financial row contents, or other source records were read.',
      totals: {
        tables: tables.length,
        columns: columnsResult.recordset.length,
        foreignKeys: foreignKeysResult.recordset.length,
        rows: tables.reduce((sum, table) => sum + table.rowCount, 0),
        tablesWithoutPrimaryKey: tables.filter(table => !table.hasPrimaryKey).map(table => `${table.schema}.${table.name}`),
      },
      summary,
      tables,
    };

    const outputDir = path.resolve(process.cwd(), 'tmp');
    await mkdir(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const jsonPath = path.join(outputDir, `legacy-database-discovery-${stamp}.json`);
    const mdPath = path.join(outputDir, `legacy-database-discovery-${stamp}.md`);
    await writeFile(jsonPath, JSON.stringify(report, null, 2), 'utf8');
    const lines = [
      '# Legacy SQL Server database discovery',
      '',
      `- Source: ${server}/${database} (${schemaFilter ?? 'all user schemas'})`,
      `- Generated: ${report.generatedAt}`,
      `- Count method: ${exactCounts ? 'exact COUNT_BIG per table' : 'SQL Server partition metadata estimate'}`,
      '- Safety: metadata only; no source row contents were read.',
      '',
      '## Totals',
      '',
      `- Tables: ${report.totals.tables}`,
      `- Columns: ${report.totals.columns}`,
      `- Foreign keys: ${report.totals.foreignKeys}`,
      `- Rows: ${report.totals.rows.toLocaleString('en-US')}`,
      `- Tables without primary keys: ${report.totals.tablesWithoutPrimaryKey.length}`,
      '',
      '## Table groups',
      '',
      '| Group | Tables | Rows |',
      '|---|---:|---:|',
      ...Object.entries(summary).sort(([a], [b]) => a.localeCompare(b))
        .map(([group, value]) => `| ${group} | ${value.tables} | ${value.rows.toLocaleString('en-US')} |`),
      '',
      '## Tables and structures',
      '',
      ...tables.map(table => [
        `### ${table.schema}.${table.name}`,
        '',
        `- Category: ${table.category}`,
        `- Rows: ${table.rowCount.toLocaleString('en-US')}`,
        `- Primary key: ${table.primaryKey.length ? table.primaryKey.join(', ') : 'MISSING — manual review required'}`,
        `- Foreign keys: ${table.foreignKeys.length}`,
        '',
        '| Column | Type | Nullable | Identity |',
        '|---|---|---|---|',
        ...table.columns.map(column => `| ${column.name} | ${column.type}${column.maxLength > 0 ? `(${column.maxLength})` : ''} | ${column.nullable ? 'yes' : 'no'} | ${column.identity ? 'yes' : 'no'} |`),
        '',
        ...(table.foreignKeys.length ? ['Relationships:', ...table.foreignKeys.map(fk => `- ${fk.column} → ${fk.references}`), ''] : []),
      ].join('\n')),
      '',
    ];
    await writeFile(mdPath, lines.join('\n'), 'utf8');
    console.log(`Discovered ${report.totals.tables} tables, ${report.totals.columns} columns and ${report.totals.foreignKeys} foreign keys.`);
    console.log(`Total source rows: ${report.totals.rows.toLocaleString('en-US')}`);
    console.log(`Tables without primary keys: ${report.totals.tablesWithoutPrimaryKey.length}`);
    console.log(`JSON report: ${path.relative(process.cwd(), jsonPath)}`);
    console.log(`Markdown report: ${path.relative(process.cwd(), mdPath)}`);
    console.log('Discovery complete. No source or operational Veridian records were modified.');
  } finally {
    await pool.close();
  }
}

main()
  .catch(error => {
    console.error('Legacy database discovery failed:', error);
    process.exitCode = 1;
  });
