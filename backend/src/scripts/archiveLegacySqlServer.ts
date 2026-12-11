import 'dotenv/config';
import { createHash } from 'node:crypto';
import sql from 'mssql';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const CHUNK_SIZE = Math.max(100, Number(process.env.LEGACY_ARCHIVE_CHUNK_SIZE || 500));
type TableMeta = { schemaName: string; tableName: string; category: string; rowCount: string; primaryKey: string[]; columns: string[]; binaryColumns: string[] };

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}
function quote(value: string): string { return `[${value.replace(/]/g, ']]')}]`; }
function jsonSafe(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value, (_key, item) => {
    if (typeof item === 'bigint') return item.toString();
    if (Buffer.isBuffer(item)) return { $binaryBase64: item.toString('base64') };
    if (item instanceof Uint8Array) return { $binaryBase64: Buffer.from(item).toString('base64') };
    if (item instanceof Date) return item.toISOString();
    return item;
  })) as Prisma.InputJsonValue;
}
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value as object).sort().map(k => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(',')}}`;
}
function hash(value: unknown): string { return createHash('sha256').update(canonical(value)).digest('hex'); }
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

async function streamTable(pool: sql.ConnectionPool, table: TableMeta, tableId: string, resumeOrdinal: bigint) {
  // The mssql runtime exposes streaming controls/events; its bundled declarations omit them.
  const request = pool.request() as any;
  request.stream = true;
  const qualified = `${quote(table.schemaName)}.${quote(table.tableName)}`;
  const binaryColumnSet = new Set(table.binaryColumns);
  // SQL Server IMAGE and TIMESTAMP/ROWVERSION are binary values, not text. Preserve their exact
  // bytes as hexadecimal and tag them in JSON so they cannot be mistaken for ordinary text.
  const selectList = table.columns.map(column => binaryColumnSet.has(column)
    ? `CONVERT(varchar(max), CONVERT(varbinary(max), r.${quote(column)}), 2) AS ${quote(column)}`
    : `CONVERT(nvarchar(max), r.${quote(column)}) AS ${quote(column)}`).join(', ');
  const select = `SELECT ${selectList} FROM ${qualified} AS r`;
  let ordinal = resumeOrdinal;
  let chunk: Prisma.LegacyArchiveRowCreateManyInput[] = [];
  let chain = Promise.resolve();
  let streamError: Error | undefined;
  const flush = () => {
    if (!chunk.length) return;
    const rows = chunk;
    chunk = [];
    chain = chain.then(async () => { await prisma.legacyArchiveRow.createMany({ data: rows }); });
  };
  request.on('row', (row: Record<string, unknown>) => {
    ordinal += 1n;
    const archivedRow = { ...row };
    for (const column of table.binaryColumns) {
      const value = archivedRow[column];
      if (value !== null && value !== undefined) archivedRow[column] = { $binaryHex: String(value) };
    }
    const payload = jsonSafe(archivedRow);
    const sourcePrimaryKey = table.primaryKey.length
      ? canonical(Object.fromEntries(table.primaryKey.map(k => [k, row[k]])))
      : null;
    chunk.push({ tableId, rowOrdinal: ordinal, sourcePrimaryKey, recordHash: hash(payload), payload });
    if (chunk.length >= CHUNK_SIZE) {
      request.pause();
      flush();
      chain.then(() => request.resume()).catch(error => { streamError = error as Error; request.cancel(); });
    }
  });
  const finished = new Promise<void>((resolve, reject) => {
    request.on('error', reject);
    request.on('done', resolve);
  });
  request.query(select);
  await finished;
  flush();
  await chain;
  if (streamError) throw streamError;
  return ordinal;
}

async function main() {
  const execute = process.argv.includes('--execute');
  const runKeyArg = process.argv.find(v => v.startsWith('--run-key='));
  const runKey = runKeyArg?.slice('--run-key='.length) || new Date().toISOString().replace(/[:.]/g, '-');
  const schemaFilter = process.env.LEGACY_SQLSERVER_SCHEMA;
  const server = required('LEGACY_SQLSERVER_SERVER');
  const database = required('LEGACY_SQLSERVER_DATABASE');
  const pool = await sql.connect({
    server, port: Number(process.env.LEGACY_SQLSERVER_PORT || 1433),
    user: required('LEGACY_SQLSERVER_USER'), password: required('LEGACY_SQLSERVER_PASSWORD'), database,
    options: { encrypt: (process.env.LEGACY_SQLSERVER_ENCRYPT || 'false').toLowerCase() === 'true',
      trustServerCertificate: (process.env.LEGACY_SQLSERVER_TRUST_CERT || 'true').toLowerCase() === 'true' },
    connectionTimeout: 30000, requestTimeout: 0,
  });
  try {
    const schemaPredicate = schemaFilter ? 'AND s.name = @schemaName' : '';
    const metadata = await pool.request()
      .input('schemaName', sql.NVarChar(128), schemaFilter || null)
      .query<{ schemaName: string; tableName: string; rowCount: string }>(`
        SELECT s.name AS schemaName, t.name AS tableName,
          CONVERT(varchar(30), COALESCE(SUM(ps.row_count), 0)) AS [rowCount]
        FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id
        LEFT JOIN sys.dm_db_partition_stats ps ON ps.object_id=t.object_id AND ps.index_id IN (0,1)
        WHERE t.is_ms_shipped=0 ${schemaPredicate}
        GROUP BY s.name,t.name ORDER BY s.name,t.name;
      `);
    const columnResult = await pool.request().query<{schemaName:string;tableName:string;columnName:string;dataType:string}>(`
      SELECT s.name AS schemaName,t.name AS tableName,c.name AS columnName,ty.name AS dataType
      FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id
      JOIN sys.columns c ON c.object_id=t.object_id
      JOIN sys.types ty ON ty.user_type_id=c.user_type_id
      WHERE t.is_ms_shipped=0 ORDER BY s.name,t.name,c.column_id;
    `);
    const columnsMap = new Map<string,string[]>();
    const binaryColumnsMap = new Map<string,string[]>();
    for (const col of columnResult.recordset) {
      const id = `${col.schemaName}.${col.tableName}`;
      columnsMap.set(id,[...(columnsMap.get(id)||[]),col.columnName]);
      if (['image', 'timestamp', 'rowversion'].includes(col.dataType.toLowerCase())) {
        binaryColumnsMap.set(id,[...(binaryColumnsMap.get(id)||[]),col.columnName]);
      }
    }
    const keys = await pool.request().query<{schemaName:string;tableName:string;columnName:string;keyOrdinal:number}>(`
      SELECT s.name AS schemaName,t.name AS tableName,c.name AS columnName,ic.key_ordinal AS keyOrdinal
      FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id
      JOIN sys.indexes i ON i.object_id=t.object_id AND i.is_primary_key=1
      JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id
      JOIN sys.columns c ON c.object_id=t.object_id AND c.column_id=ic.column_id
      WHERE t.is_ms_shipped=0 ORDER BY s.name,t.name,ic.key_ordinal;
    `);
    const keyMap = new Map<string,string[]>();
    for (const k of keys.recordset) {
      const id = `${k.schemaName}.${k.tableName}`;
      keyMap.set(id,[...(keyMap.get(id)||[]),k.columnName]);
    }
    const tables: TableMeta[] = metadata.recordset.map((t: {schemaName:string;tableName:string;rowCount:string}) => ({
      ...t, primaryKey:keyMap.get(`${t.schemaName}.${t.tableName}`)||[],
      columns:columnsMap.get(`${t.schemaName}.${t.tableName}`)||[],
      binaryColumns:binaryColumnsMap.get(`${t.schemaName}.${t.tableName}`)||[],
      category:classifyTable(t.tableName),
    }));
    const total = tables.reduce((n,t)=>n+BigInt(t.rowCount),0n);
    console.log(`LEGACY ARCHIVE ${execute?'EXECUTION':'PREVIEW'}: ${server}/${database}`);
    console.log(`Tables: ${tables.length}; source rows (metadata estimate): ${total.toString()}`);
    console.log('Every source table is archived independently. This does not write operational HMS records.');
    if (!execute) {
      console.log('Preview only. To archive, first back up the Veridian database, then run with --execute and an explicit --run-key=... .');
      return;
    }
    const run = await prisma.legacyArchiveRun.upsert({
      where:{sourceSystem_sourceDatabase_runKey:{sourceSystem:'sqlserver',sourceDatabase:database,runKey}},
      create:{sourceSystem:'sqlserver',sourceServer:server,sourceDatabase:database,runKey,status:'running'},
      update:{status:'running',errorMessage:null,completedAt:null},
    });
    for (const table of tables) {
      const sourceCountBefore = BigInt((await pool.request().query<{total:string}>(`SELECT COUNT_BIG(*) AS total FROM ${quote(table.schemaName)}.${quote(table.tableName)};`)).recordset[0].total);
      const tableKey = {
        runId_sourceSchema_sourceTable: {
          runId: run.id,
          sourceSchema: table.schemaName,
          sourceTable: table.tableName,
        },
      };
      // Never refresh expectedCount on a completed archive row. Doing so before the
      // completed-status check can overwrite the count that was originally verified,
      // making a later source change look like a successfully archived table.
      const existingState = await prisma.legacyArchiveTable.findUnique({ where: tableKey });
      const state = existingState ?? await prisma.legacyArchiveTable.create({
        data: {
          runId: run.id,
          sourceSchema: table.schemaName,
          sourceTable: table.tableName,
          category: table.category,
          hasPrimaryKey: table.primaryKey.length > 0,
          primaryKey: table.primaryKey,
          expectedCount: sourceCountBefore,
          status: 'pending',
        },
      });
if (state.status === 'completed') {
  const archivedCount = BigInt(state.archivedCount);
  const recordedExpectedCount =
    state.expectedCount == null ? null : BigInt(state.expectedCount);

  if (recordedExpectedCount === null) {
    console.warn(
      `WARN ${table.schemaName}.${table.tableName}: completed archive has no recorded expected count; archived=${archivedCount.toString()}. Preserving existing archive.`,
    );
  } else if (archivedCount !== recordedExpectedCount) {
    console.warn(
      `WARN ${table.schemaName}.${table.tableName}: completed archive metadata does not reconcile; expected=${recordedExpectedCount.toString()} archived=${archivedCount.toString()}. Preserving existing archive.`,
    );
  }

  if (sourceCountBefore !== archivedCount) {
    console.warn(
      `SOURCE COUNT DRIFT ${table.schemaName}.${table.tableName}: archived=${archivedCount.toString()} current-source=${sourceCountBefore.toString()}. The completed archive is unchanged; investigate separately.`,
    );
  } else {
    console.log(
      `SKIP ${table.schemaName}.${table.tableName}: completed archive verified; no changes made`,
    );
  }

  continue;
}
      // Refresh the expected count only for a new or incomplete table that will be archived now.
      await prisma.legacyArchiveTable.update({
        where: { id: state.id },
        data: { expectedCount: sourceCountBefore },
      });
      // Restart an incomplete table from zero. The row ordinal is a run-local locator, not a business key.
      await prisma.legacyArchiveRow.deleteMany({where:{tableId:state.id}});
      await prisma.legacyArchiveTable.update({where:{id:state.id},data:{status:'archiving',archivedCount:0n,startedAt:new Date(),completedAt:null,errorMessage:null}});
      try {
        const endOrdinal = await streamTable(pool,table,state.id,0n);
        const actual = endOrdinal;
        const sourceCount = BigInt((await pool.request().query<{total:string}>(`SELECT COUNT_BIG(*) AS total FROM ${quote(table.schemaName)}.${quote(table.tableName)};`)).recordset[0].total);
        const ok = actual === sourceCountBefore && actual === sourceCount;
        await prisma.legacyArchiveTable.update({where:{id:state.id},data:{
          archivedCount:actual,status:ok?'completed':'failed',completedAt:ok?new Date():null,
          errorMessage:ok?null:`Streamed ${actual.toString()} rows; source before=${sourceCountBefore.toString()}, after=${sourceCount.toString()}`,
        }});
        console.log(`${ok?'PASS':'FAIL'} ${table.schemaName}.${table.tableName}: archived=${actual.toString()} source-before=${sourceCountBefore.toString()} source-after=${sourceCount.toString()}`);
        if (!ok) throw new Error(`Row count changed or did not reconcile for ${table.schemaName}.${table.tableName}`);
      } catch (error) {
        await prisma.legacyArchiveTable.update({where:{id:state.id},data:{status:'failed',errorMessage:String(error)}});
        throw error;
      }
    }
    const states = await prisma.legacyArchiveTable.findMany({where:{runId:run.id},select:{status:true}});
    const failed = states.filter(x=>x.status!=='completed').length;
    await prisma.legacyArchiveRun.update({where:{id:run.id},data:{status:failed?'failed':'completed',completedAt:failed?null:new Date()}});
    if (failed) throw new Error(`${failed} table(s) remain incomplete`);
    console.log(`ARCHIVE COMPLETE: runKey=${runKey}; tables=${states.length}`);
  } catch (error) {
    console.error('Legacy archive failed:',error);
    throw error;
  } finally {
    await pool.close();
  }
}

main().catch(error=>{ console.error(error); process.exitCode=1; }).finally(async()=>prisma.$disconnect());
