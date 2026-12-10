import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sql from 'mssql';

type TableMeta = { schemaName: string; tableName: string };
type ColumnMeta = {
  schemaName: string;
  tableName: string;
  columnName: string;
  dataType: string;
  ordinal: number;
};
type KeyMeta = {
  schemaName: string;
  tableName: string;
  columnName: string;
  keyOrdinal: number;
};
type ForeignKeyMeta = {
  constraintName: string;
  fromSchema: string;
  fromTable: string;
  fromColumn: string;
  toSchema: string;
  toTable: string;
  toColumn: string;
  ordinal: number;
};
type ForeignKeyGroup = {
  name: string;
  fromSchema: string;
  fromTable: string;
  toSchema: string;
  toTable: string;
  columns: Array<{ from: string; to: string; ordinal: number }>;
};

const quote = (identifier: string) => `[${identifier.replace(/]/g, ']]')}]`;
const qualified = (schema: string, table: string) => `${quote(schema)}.${quote(table)}`;
const numberValue = (value: string | number | bigint | null | undefined) =>
  value == null ? 0 : Number(value);

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function main() {
  const schemaFilter = process.env.LEGACY_SQLSERVER_SCHEMA || null;
  const skipOrphans = process.argv.includes('--skip-orphans');
  const skipDates = process.argv.includes('--skip-date-ranges');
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
    requestTimeout: 120000,
  });

  try {
    const source = {
      server: env('LEGACY_SQLSERVER_SERVER'),
      database: env('LEGACY_SQLSERVER_DATABASE'),
      schema: schemaFilter || 'all user schemas',
    };
    console.log(`READ-ONLY LEGACY DATA PROFILE: ${source.server}/${source.database}`);
    console.log('Aggregate checks only: exact counts, key nulls, foreign-key orphans and date ranges.');
    console.log('No patient-level rows, names, identifiers, clinical text or financial references are exported.');

    const metadataQuery = <T>(query: string) =>
      pool.request().input('schema', sql.NVarChar(128), schemaFilter).query<T>(query);
    const [tablesResult, columnsResult, primaryKeysResult, foreignKeysResult] = await Promise.all([
      metadataQuery<TableMeta>(`
        SELECT s.name AS schemaName, t.name AS tableName
        FROM sys.tables t
        INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
        WHERE t.is_ms_shipped = 0 AND (@schema IS NULL OR s.name = @schema)
        ORDER BY s.name, t.name;
      `),
      metadataQuery<ColumnMeta>(`
        SELECT s.name AS schemaName, t.name AS tableName, c.name AS columnName,
          ty.name AS dataType, c.column_id AS ordinal
        FROM sys.tables t
        INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
        INNER JOIN sys.columns c ON c.object_id = t.object_id
        INNER JOIN sys.types ty ON ty.user_type_id = c.user_type_id
        WHERE t.is_ms_shipped = 0 AND (@schema IS NULL OR s.name = @schema)
        ORDER BY s.name, t.name, c.column_id;
      `),
      metadataQuery<KeyMeta>(`
        SELECT s.name AS schemaName, t.name AS tableName, c.name AS columnName,
          ic.key_ordinal AS keyOrdinal
        FROM sys.tables t
        INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
        INNER JOIN sys.indexes i ON i.object_id = t.object_id AND i.is_primary_key = 1
        INNER JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
        INNER JOIN sys.columns c ON c.object_id = t.object_id AND c.column_id = ic.column_id
        WHERE t.is_ms_shipped = 0 AND (@schema IS NULL OR s.name = @schema)
        ORDER BY s.name, t.name, ic.key_ordinal;
      `),
      metadataQuery<ForeignKeyMeta>(`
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
          AND (@schema IS NULL OR fs.name = @schema)
        ORDER BY fs.name, ft.name, fk.name, fkc.constraint_column_id;
      `),
    ]);

    const columnsByTable = new Map<string, ColumnMeta[]>();
    for (const column of columnsResult.recordset) {
      const key = `${column.schemaName}.${column.tableName}`;
      const list = columnsByTable.get(key) ?? [];
      list.push(column);
      columnsByTable.set(key, list);
    }
    const primaryKeysByTable = new Map<string, string[]>();
    for (const key of primaryKeysResult.recordset) {
      const id = `${key.schemaName}.${key.tableName}`;
      const list = primaryKeysByTable.get(id) ?? [];
      list.push(key.columnName);
      primaryKeysByTable.set(id, list);
    }

    const foreignKeyGroups = new Map<string, ForeignKeyGroup>();
    for (const fk of foreignKeysResult.recordset) {
      const id = `${fk.fromSchema}.${fk.fromTable}.${fk.constraintName}`;
      const group = foreignKeyGroups.get(id) ?? {
        name: fk.constraintName,
        fromSchema: fk.fromSchema,
        fromTable: fk.fromTable,
        toSchema: fk.toSchema,
        toTable: fk.toTable,
        columns: [],
      };
      group.columns.push({ from: fk.fromColumn, to: fk.toColumn, ordinal: fk.ordinal });
      foreignKeyGroups.set(id, group);
    }
    const fkGroups = [...foreignKeyGroups.values()];
    const tables = [];

    for (const table of tablesResult.recordset) {
      const id = `${table.schemaName}.${table.tableName}`;
      const tableColumns = columnsByTable.get(id) ?? [];
      const primaryKey = primaryKeysByTable.get(id) ?? [];
      const keyColumns = new Set<string>(primaryKey);
      for (const fk of fkGroups.filter(item => item.fromSchema === table.schemaName && item.fromTable === table.tableName)) {
        for (const column of fk.columns) keyColumns.add(column.from);
      }

      let exactRows = 0;
      let countError: string | undefined;
      try {
        const result = await pool.request().query<{ total: string | number }>(
          `SELECT COUNT_BIG(*) AS total FROM ${qualified(table.schemaName, table.tableName)};`,
        );
        exactRows = numberValue(result.recordset[0]?.total);
      } catch (error) {
        countError = errorMessage(error);
      }

      const nullCounts: Array<{ column: string; nullRows: number }> = [];
      for (const column of keyColumns) {
        try {
          const result = await pool.request().query<{ total: string | number }>(
            `SELECT COUNT_BIG(*) AS total FROM ${qualified(table.schemaName, table.tableName)} WHERE ${quote(column)} IS NULL;`,
          );
          nullCounts.push({ column, nullRows: numberValue(result.recordset[0]?.total) });
        } catch (error) {
          nullCounts.push({ column, nullRows: -1 });
          console.warn(`Could not profile nulls for ${id}.${column}: ${errorMessage(error)}`);
        }
      }

      const dateRanges: Array<{ column: string; min: string | null; max: string | null }> = [];
      if (!skipDates) {
        for (const column of tableColumns.filter(item =>
          ['date', 'datetime', 'datetime2', 'smalldatetime', 'datetimeoffset'].includes(item.dataType.toLowerCase()),
        )) {
          try {
            const result = await pool.request().query<{ minValue: string | null; maxValue: string | null }>(
              `SELECT CONVERT(varchar(33), MIN(${quote(column.columnName)}), 126) AS minValue,
                CONVERT(varchar(33), MAX(${quote(column.columnName)}), 126) AS maxValue
              FROM ${qualified(table.schemaName, table.tableName)};`,
            );
            dateRanges.push({
              column: column.columnName,
              min: result.recordset[0]?.minValue ?? null,
              max: result.recordset[0]?.maxValue ?? null,
            });
          } catch (error) {
            dateRanges.push({ column: column.columnName, min: null, max: null });
            console.warn(`Could not profile date range for ${id}.${column.columnName}: ${errorMessage(error)}`);
          }
        }
      }

      tables.push({
        schema: table.schemaName,
        name: table.tableName,
        exactRows,
        primaryKey,
        hasPrimaryKey: primaryKey.length > 0,
        keyNullCounts: nullCounts,
        dateRanges,
        countError,
        duplicateCheck: primaryKey.length
          ? 'Not separately run: SQL Server enforces uniqueness of the declared primary key.'
          : 'Not assessed: define and approve a stable composite key before testing duplicates.',
      });
      console.log(`Profiled ${id}: ${exactRows.toLocaleString('en-US')} rows`);
    }

    const relationships = [];
    if (!skipOrphans) {
      for (const fk of fkGroups) {
        const ordered = [...fk.columns].sort((a, b) => a.ordinal - b.ordinal);
        const join = ordered.map(column => `p.${quote(column.to)} = c.${quote(column.from)}`).join(' AND ');
        const allChildKeysPresent = ordered.map(column => `c.${quote(column.from)} IS NOT NULL`).join(' AND ');
        try {
          const result = await pool.request().query<{ total: string | number }>(`
            SELECT COUNT_BIG(*) AS total
            FROM ${qualified(fk.fromSchema, fk.fromTable)} c
            WHERE ${allChildKeysPresent}
              AND NOT EXISTS (
                SELECT 1 FROM ${qualified(fk.toSchema, fk.toTable)} p WHERE ${join}
              );
          `);
          relationships.push({
            constraint: fk.name,
            from: `${fk.fromSchema}.${fk.fromTable}`,
            to: `${fk.toSchema}.${fk.toTable}`,
            columns: ordered,
            orphanRows: numberValue(result.recordset[0]?.total),
          });
        } catch (error) {
          relationships.push({
            constraint: fk.name,
            from: `${fk.fromSchema}.${fk.fromTable}`,
            to: `${fk.toSchema}.${fk.toTable}`,
            columns: ordered,
            orphanRows: null,
            error: errorMessage(error),
          });
        }
        console.log(`Checked relationship ${fk.name}`);
      }
    }

    const summary = {
      tables: tables.length,
      exactRows: tables.reduce((sum, table) => sum + table.exactRows, 0),
      tablesWithoutPrimaryKey: tables.filter(table => !table.hasPrimaryKey).length,
      tablesWithCountErrors: tables.filter(table => table.countError).length,
      keyColumnsWithNulls: tables.reduce(
        (sum, table) => sum + table.keyNullCounts.filter(item => item.nullRows > 0).length, 0,
      ),
      foreignKeyRelationshipsChecked: relationships.length,
      relationshipsWithOrphans: relationships.filter(item => item.orphanRows !== null && item.orphanRows > 0).length,
      relationshipsWithErrors: relationships.filter(item => item.error).length,
    };

    const report = {
      generatedAt: new Date().toISOString(),
      source,
      mode: 'read-only aggregate profiling',
      checks: {
        exactRowCounts: true,
        primaryAndForeignKeyNullCounts: true,
        foreignKeyOrphans: !skipOrphans,
        dateRanges: !skipDates,
        duplicateDetection: 'Not guessed. Primary keys are enforced by SQL Server; tables without primary keys require an approved composite key.',
      },
      privacy: 'Aggregate metadata only. No source row contents, patient identifiers, clinical text, prescriptions, payment references or names are exported.',
      summary,
      tables,
      relationships,
    };

    const outputDir = path.resolve(process.cwd(), 'tmp');
    await mkdir(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const jsonPath = path.join(outputDir, `legacy-data-profile-${stamp}.json`);
    const mdPath = path.join(outputDir, `legacy-data-profile-${stamp}.md`);
    await writeFile(jsonPath, JSON.stringify(report, null, 2), 'utf8');

    const markdown = [
      '# Legacy SQL Server aggregate data profile',
      '',
      `- Source: ${source.server}/${source.database} (${source.schema})`,
      `- Generated: ${report.generatedAt}`,
      '- Mode: read-only aggregate profiling',
      '- Privacy: no patient-level or transaction-level values exported.',
      '',
      '## Summary',
      '',
      '| Check | Result |',
      '|---|---:|',
      ...Object.entries(summary).map(([key, value]) => `| ${key} | ${value.toLocaleString('en-US')} |`),
      '',
      '## Tables',
      '',
      '| Table | Exact rows | Primary key | Key columns with nulls | Date columns checked |',
      '|---|---:|---|---:|---:|',
      ...tables.map(table => `| ${table.schema}.${table.name} | ${table.exactRows.toLocaleString('en-US')} | ${table.hasPrimaryKey ? table.primaryKey.join(', ') : 'MISSING'} | ${table.keyNullCounts.filter(item => item.nullRows > 0).length} | ${table.dateRanges.length} |`),
      '',
      '## Key-column null counts',
      '',
      ...tables.flatMap(table => table.keyNullCounts.filter(item => item.nullRows !== 0).map(item =>
        `- ${table.schema}.${table.name}.${item.column}: ${item.nullRows < 0 ? 'check failed' : item.nullRows.toLocaleString('en-US') + ' null rows'}`,
      )),
      '',
      '## Date ranges',
      '',
      ...tables.flatMap(table => table.dateRanges.map(item =>
        `- ${table.schema}.${table.name}.${item.column}: ${item.min ?? 'no value'} to ${item.max ?? 'no value'}`,
      )),
      '',
      '## Foreign-key orphan checks',
      '',
      '| Relationship | Orphan rows |',
      '|---|---:|',
      ...relationships.map(item => `| ${item.from} → ${item.to} (${item.constraint}) | ${item.orphanRows === null ? 'ERROR' : item.orphanRows.toLocaleString('en-US')} |`),
      '',
      '## Interpretation notes',
      '',
      '- Exact row counts are counted from source tables during this run.',
      '- A non-zero orphan count means child key values have no matching parent row under the declared relationship.',
      '- Null child foreign-key values are excluded from orphan counts, matching SQL Server foreign-key semantics.',
      '- Tables without primary keys are not assigned invented row identities. Their duplicate checks require a reviewed composite key.',
      '- This report does not import or modify source or Veridian records.',
      '',
    ].join('\n');
    await writeFile(mdPath, markdown, 'utf8');

    console.log('');
    console.log('LEGACY DATA PROFILE COMPLETE');
    console.log(`Tables: ${summary.tables}`);
    console.log(`Exact source rows: ${summary.exactRows.toLocaleString('en-US')}`);
    console.log(`Tables without primary keys: ${summary.tablesWithoutPrimaryKey}`);
    console.log(`Foreign-key relationships checked: ${summary.foreignKeyRelationshipsChecked}`);
    console.log(`Relationships with orphan rows: ${summary.relationshipsWithOrphans}`);
    console.log(`JSON report: ${path.relative(process.cwd(), jsonPath)}`);
    console.log(`Markdown report: ${path.relative(process.cwd(), mdPath)}`);
    console.log('No source or operational Veridian records were modified.');
  } finally {
    await pool.close();
  }
}

main().catch(error => {
  console.error('Legacy data profiling failed:', error);
  process.exitCode = 1;
});
