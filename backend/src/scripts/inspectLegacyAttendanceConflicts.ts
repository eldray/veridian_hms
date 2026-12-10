import 'dotenv/config';
import sql from 'mssql';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const TABLE = 'Attendance_Service';
const CONFLICT_KEYS = ['69575', '69576', '69584', '69585'];

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function quoteIdentifier(value: string): string {
  return `[${value.replace(/]/g, ']]')}]`;
}

async function main() {
  const schemaName = process.env.LEGACY_SQLSERVER_SCHEMA || 'dbo';
  const sourceDatabase = required('LEGACY_SQLSERVER_DATABASE');
  const sourceSystem = 'sqlserver';

  const pool = await sql.connect({
    server: required('LEGACY_SQLSERVER_SERVER'),
    port: Number(process.env.LEGACY_SQLSERVER_PORT || 1433),
    user: required('LEGACY_SQLSERVER_USER'),
    password: required('LEGACY_SQLSERVER_PASSWORD'),
    database: sourceDatabase,
    options: {
      encrypt: (process.env.LEGACY_SQLSERVER_ENCRYPT || 'false').toLowerCase() === 'true',
      trustServerCertificate: (process.env.LEGACY_SQLSERVER_TRUST_CERT || 'true').toLowerCase() === 'true',
    },
    connectionTimeout: 30000,
    requestTimeout: 120000,
  });

  try {
    const metadata = await pool.request()
      .input('schemaName', sql.NVarChar(128), schemaName)
      .input('tableName', sql.NVarChar(128), TABLE)
      .query<{ columnName: string; keyOrdinal: number | null }>(`
        SELECT c.name AS columnName, ic.key_ordinal AS keyOrdinal
        FROM sys.tables t
        INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
        INNER JOIN sys.columns c ON c.object_id = t.object_id
        LEFT JOIN sys.indexes i ON i.object_id = t.object_id AND i.is_primary_key = 1
        LEFT JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.column_id = c.column_id
        WHERE s.name = @schemaName AND t.name = @tableName
        ORDER BY c.column_id;
      `);

    const columns = metadata.recordset.map(row => row.columnName);
    const primaryKey = metadata.recordset
      .filter(row => row.keyOrdinal !== null)
      .sort((a, b) => Number(a.keyOrdinal) - Number(b.keyOrdinal))
      .map(row => row.columnName);
    if (!columns.length || !primaryKey.length) throw new Error('Could not resolve source columns and primary key.');

    const request = pool.request();
    const predicates = CONFLICT_KEYS.map((key, index) => {
      const parts: string[] = primaryKey.length === 1 ? [key] : JSON.parse(key);
      if (parts.length !== primaryKey.length) throw new Error(`Invalid composite source key: ${key}`);
      const terms = primaryKey.map((column, partIndex) => {
        const parameter = `k${index}_${partIndex}`;
        request.input(parameter, sql.NVarChar(4000), parts[partIndex]);
        return `${quoteIdentifier(column)} = @${parameter}`;
      });
      return `(${terms.join(' AND ')})`;
    });

    const selectList = columns
      .map(column => `CONVERT(nvarchar(max), ${quoteIdentifier(column)}) AS ${quoteIdentifier(column)}`)
      .join(', ');
    const source = await request.query<Record<string, string | null>>(
      `SELECT ${selectList} FROM ${quoteIdentifier(schemaName)}.${quoteIdentifier(TABLE)} WHERE ${predicates.join(' OR ')};`,
    );

    console.log(`READ-ONLY CONFLICT INSPECTION: ${schemaName}.${TABLE}`);
    console.log(`Source rows found: ${source.recordset.length}/${CONFLICT_KEYS.length}`);

    for (const row of source.recordset) {
      const parts = primaryKey.map(column => row[column]);
      const sourcePrimaryKey = parts.length === 1 ? String(parts[0]) : JSON.stringify(parts);
      const staged = await prisma.legacyImportRecord.findUnique({
        where: {
          sourceSystem_sourceDatabase_sourceSchema_sourceTable_sourcePrimaryKey: {
            sourceSystem,
            sourceDatabase,
            sourceSchema: schemaName,
            sourceTable: TABLE,
            sourcePrimaryKey,
          },
        },
        select: { recordHash: true, payload: true, batch: { select: { batchKey: true } } },
      });

      if (!staged) {
        console.log(`\nKEY ${sourcePrimaryKey}: no staged record found`);
        continue;
      }

      const oldPayload = staged.payload as Record<string, string | null>;
      const changed = columns.filter(column => (oldPayload[column] ?? null) !== (row[column] ?? null));
      console.log(`\nKEY ${sourcePrimaryKey} | originally staged batch: ${staged.batch.batchKey}`);
      if (!changed.length) {
        console.log('No field differences found; inspect hash normalization.');
        continue;
      }
      for (const column of changed) {
        console.log(`  ${column}: staged=${JSON.stringify(oldPayload[column] ?? null)} | current=${JSON.stringify(row[column] ?? null)}`);
      }
    }
    console.log('\nInspection complete. No source or target records were changed.');
  } finally {
    await pool.close();
  }
}

main()
  .catch(error => {
    console.error('Conflict inspection failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
