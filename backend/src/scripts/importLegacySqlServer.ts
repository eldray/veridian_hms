import 'dotenv/config';
import { createHash } from 'node:crypto';
import sql from 'mssql';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const SOURCE_TABLES = [
  'Service_Category',
  'service_result_types',
  'Service_List',
  'service_result_templates',
  'Service_Tariff_Batch',
  'Service_Tariff',
  'accreditor_service_exempts_status',
  'accreditor_service_exempts',
  'Accreditor_Service_Exempts_old',
  'AccreditorServiceTopUps',
  'ANCServiceTable',
  'nhis_opd_claims_options',
  'patient_startup_services',
  'Attendance_Service',
  'attendance_service_results',
  'attendance_service_requests',
] as const;

type SourceRow = Record<string, string | null>;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function quoteIdentifier(value: string): string {
  return `[${value.replace(/]/g, ']]')}]`;
}

function stableJson(value: Record<string, string | null>): string {
  const ordered: Record<string, string | null> = {};
  for (const key of Object.keys(value).sort()) ordered[key] = value[key];
  return JSON.stringify(ordered);
}

function hashRow(payload: Record<string, string | null>): string {
  return createHash('sha256').update(stableJson(payload), 'utf8').digest('hex');
}

async function getPrimaryKey(pool: sql.ConnectionPool, schemaName: string, tableName: string) {
  const result = await pool.request()
    .input('schemaName', sql.NVarChar(128), schemaName)
    .input('tableName', sql.NVarChar(128), tableName)
    .query<{ columnName: string; keyOrdinal: number }>(`
      SELECT c.name AS columnName, ic.key_ordinal AS keyOrdinal
      FROM sys.tables t
      INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
      INNER JOIN sys.indexes i ON i.object_id = t.object_id AND i.is_primary_key = 1
      INNER JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
      INNER JOIN sys.columns c ON c.object_id = t.object_id AND c.column_id = ic.column_id
      WHERE s.name = @schemaName AND t.name = @tableName
      ORDER BY ic.key_ordinal;
    `);
  const keys = result.recordset.map(row => row.columnName);
  if (!keys.length) throw new Error(`No primary key found for [${schemaName}].[${tableName}]; refusing an unsafe import.`);
  return keys;
}

async function getColumns(pool: sql.ConnectionPool, schemaName: string, tableName: string) {
  const result = await pool.request()
    .input('schemaName', sql.NVarChar(128), schemaName)
    .input('tableName', sql.NVarChar(128), tableName)
    .query<{ columnName: string }>(`
      SELECT c.name AS columnName
      FROM sys.tables t
      INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
      INNER JOIN sys.columns c ON c.object_id = t.object_id
      WHERE s.name = @schemaName AND t.name = @tableName
      ORDER BY c.column_id;
    `);
  if (!result.recordset.length) throw new Error(`Source table [${schemaName}].[${tableName}] was not found.`);
  return result.recordset.map(row => row.columnName);
}

async function countRows(pool: sql.ConnectionPool, schemaName: string, tableName: string): Promise<number> {
  const result = await pool.request().query<{ total: number }>(
    `SELECT COUNT_BIG(*) AS total FROM ${quoteIdentifier(schemaName)}.${quoteIdentifier(tableName)};`,
  );
  return Number(result.recordset[0].total);
}

async function readPage(
  pool: sql.ConnectionPool,
  schemaName: string,
  tableName: string,
  columns: string[],
  primaryKey: string[],
  offset: number,
  pageSize: number,
): Promise<SourceRow[]> {
  const selectList = columns
    .map(column => `CONVERT(nvarchar(max), ${quoteIdentifier(column)}) AS ${quoteIdentifier(column)}`)
    .join(', ');
  const orderBy = primaryKey.map(quoteIdentifier).join(', ');
  const outerSelectList = columns
    .map(column => `[paged].${quoteIdentifier(column)} AS ${quoteIdentifier(column)}`)
    .join(', ');

  // SQL Server 2008 R2 has ROW_NUMBER but does not support FOR JSON.
  // Return ordinary rows through the driver and normalize values here.
  const query = `
    SELECT ${outerSelectList}
    FROM (
      SELECT ${selectList},
        ROW_NUMBER() OVER (ORDER BY ${orderBy}) AS [__legacy_row_number]
      FROM ${quoteIdentifier(schemaName)}.${quoteIdentifier(tableName)}
    ) AS [paged]
    WHERE [paged].[__legacy_row_number] > @offset
      AND [paged].[__legacy_row_number] <= (@offset + @pageSize)
    ORDER BY [paged].[__legacy_row_number];
  `;
  const result = await pool.request()
    .input('offset', sql.Int, offset)
    .input('pageSize', sql.Int, pageSize)
    .query<Record<string, unknown>>(query);

  return result.recordset.map(row => {
    const normalized: SourceRow = {};
    for (const column of columns) {
      const value = row[column];
      normalized[column] = value === null || value === undefined ? null : String(value);
    }
    return normalized;
  });
}

function primaryKeyValue(row: SourceRow, keys: string[]): string {
  const parts = keys.map(key => {
    const value = row[key];
    if (value === null || value === undefined) throw new Error(`Primary key column ${key} is NULL.`);
    return value;
  });
  return parts.length === 1 ? parts[0] : JSON.stringify(parts);
}

async function importTable(
  pool: sql.ConnectionPool,
  sourceDatabase: string,
  schemaName: string,
  tableName: string,
  batchKey: string,
  pageSize: number,
) {
  const [columns, primaryKey] = await Promise.all([
    getColumns(pool, schemaName, tableName),
    getPrimaryKey(pool, schemaName, tableName),
  ]);
  const expectedCount = await countRows(pool, schemaName, tableName);
  const sourceSystem = 'sqlserver';
  const batch = await prisma.legacyImportBatch.upsert({
    where: {
      sourceSystem_sourceDatabase_sourceSchema_sourceTable_batchKey: {
        sourceSystem, sourceDatabase, sourceSchema: schemaName, sourceTable: tableName, batchKey,
      },
    },
    create: {
      sourceSystem, sourceDatabase, sourceSchema: schemaName, sourceTable: tableName,
      batchKey, expectedCount, status: 'importing', startedAt: new Date(), importedCount: 0,
    },
    update: {
      expectedCount, status: 'importing', startedAt: new Date(), completedAt: null, errorMessage: null,
    },
  });

  let insertedCount = 0;
  let identicalCount = 0;
  let updatedCount = 0;

  try {
    for (let offset = 0; offset < expectedCount; offset += pageSize) {
      const rows = await readPage(pool, schemaName, tableName, columns, primaryKey, offset, pageSize);
      const newRows: Array<{
        batchId: string; sourceSystem: string; sourceDatabase: string; sourceSchema: string;
        sourceTable: string; sourcePrimaryKey: string; recordHash: string;
        payload: Record<string, string | null>; importedAt: Date;
      }> = [];

      for (const row of rows) {
        const sourcePrimaryKey = primaryKeyValue(row, primaryKey);
        const recordHash = hashRow(row);
        const existing = await prisma.legacyImportRecord.findUnique({
          where: {
            sourceSystem_sourceDatabase_sourceSchema_sourceTable_sourcePrimaryKey: {
              sourceSystem, sourceDatabase, sourceSchema: schemaName,
              sourceTable: tableName, sourcePrimaryKey,
            },
          },
          select: { id: true, batchId: true, recordHash: true, payload: true },
        });

        if (existing) {
          if (existing.recordHash === recordHash) {
            identicalCount += 1;
          } else {
            const changedAt = new Date();
            await prisma.$transaction(async (tx) => {
              await tx.legacyImportRecordRevision.create({
                data: {
                  recordId: existing.id,
                  batchId: batch.id,
                  previousBatchId: existing.batchId,
                  sourceSystem,
                  sourceDatabase,
                  sourceSchema: schemaName,
                  sourceTable: tableName,
                  sourcePrimaryKey,
                  previousRecordHash: existing.recordHash,
                  newRecordHash: recordHash,
                  previousPayload: existing.payload as Prisma.InputJsonValue,
                  newPayload: row as Prisma.InputJsonValue,
                  changedAt,
                },
              });
              await tx.legacyImportRecord.update({
                where: { id: existing.id },
                data: {
                  batchId: batch.id,
                  recordHash,
                  payload: row as Prisma.InputJsonValue,
                  importedAt: changedAt,
                },
              });
            });
            updatedCount += 1;
          }
          continue;
        }

        newRows.push({
          batchId: batch.id, sourceSystem, sourceDatabase, sourceSchema: schemaName,
          sourceTable: tableName, sourcePrimaryKey, recordHash, payload: row, importedAt: new Date(),
        });
      }

      if (newRows.length) {
        const created = await prisma.legacyImportRecord.createMany({ data: newRows, skipDuplicates: true });
        insertedCount += created.count;
      }
      console.log(`  ${tableName}: checked ${Math.min(offset + rows.length, expectedCount)}/${expectedCount}`);
    }

    if (conflicts.length) {
      const sample = conflicts.slice(0, 10).join(', ');
      throw new Error(`${conflicts.length} source key(s) already exist with different content. Examples: ${sample}`);
    }

    const reconciledCount = insertedCount + identicalCount + updatedCount;
    if (reconciledCount !== expectedCount) {
      throw new Error(`Count mismatch: source=${expectedCount}, inserted=${insertedCount}, identical=${identicalCount}, updated=${updatedCount}.`);
    }

    await prisma.legacyImportBatch.update({
      where: { id: batch.id },
      data: { status: 'imported', expectedCount, importedCount: reconciledCount, completedAt: new Date() },
    });
    console.log(`✓ ${schemaName}.${tableName}: ${expectedCount} source rows reconciled (${insertedCount} new, ${identicalCount} unchanged, ${updatedCount} updated with revision history)`);
  } catch (error) {
    await prisma.legacyImportBatch.update({
      where: { id: batch.id },
      data: { status: 'failed', expectedCount, importedCount: insertedCount + updatedCount, errorMessage: error instanceof Error ? error.message : String(error) },
    });
    throw error;
  }
}

async function main() {
  const schemaName = process.env.LEGACY_SQLSERVER_SCHEMA || 'dbo';
  const sourceDatabase = required('LEGACY_SQLSERVER_DATABASE');
  const batchKey = process.env.LEGACY_IMPORT_BATCH_KEY || new Date().toISOString().slice(0, 10);
  const pageSize = Math.max(50, Math.min(1000, Number(process.env.LEGACY_IMPORT_PAGE_SIZE || 250)));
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
    console.log(`Legacy SQL Server source: ${sourceDatabase}; schema: ${schemaName}; snapshot: ${batchKey}`);
    console.log(`Target PostgreSQL database: connected through DATABASE_URL`);
    for (const tableName of SOURCE_TABLES) {
      await importTable(pool, sourceDatabase, schemaName, tableName, batchKey, pageSize);
    }
    console.log('Legacy service staging import completed. No operational HMS tables were modified.');
  } finally {
    await pool.close();
  }
}

main()
  .catch(error => {
    console.error('Legacy migration stopped:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
