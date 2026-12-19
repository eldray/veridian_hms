import { Router } from 'express';
import { spawn, ChildProcess } from 'node:child_process';
import path from 'node:path';
import sql from 'mssql';
import prisma from '../../core/database/prisma.client';
import { protect, requireAdmin } from '../../middleware/authMiddleware';

type SourceConfig = {
  facilityName?: string;
  facilitySlug?: string;
  server: string;
  database: string;
  username: string;
  password: string;
  port?: number;
  schema?: string;
  encrypt?: boolean;
  trustServerCertificate?: boolean;
};

const activeArchives = new Map<string, ChildProcess>();

function readConfig(body: Partial<SourceConfig>): SourceConfig {
  const server = String(body.server || '').trim();
  const database = String(body.database || '').trim();
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  if (!server || !database || !username || !password) {
    throw new Error('Server, database, username and password are required.');
  }
  const port = Number(body.port || 1433);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be between 1 and 65535.');
  const schema = String(body.schema || '').trim();
  if (schema && !/^[A-Za-z0-9_]+$/.test(schema)) throw new Error('Schema contains unsupported characters.');
  return {
    facilityName: String(body.facilityName || '').trim(),
    facilitySlug: String(body.facilitySlug || '').trim(),
    server, database, username, password, port, schema,
    encrypt: body.encrypt === true,
    trustServerCertificate: body.trustServerCertificate !== false,
  };
}

function sqlConfig(source: SourceConfig): sql.config {
  return {
    server: source.server,
    port: source.port || 1433,
    user: source.username,
    password: source.password,
    database: source.database,
    options: {
      encrypt: source.encrypt === true,
      trustServerCertificate: source.trustServerCertificate !== false,
    },
    connectionTimeout: 15000,
    requestTimeout: 30000,
  };
}

function safeSlug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
}

export function createLegacyMigrationRoutes(): Router {
  const router = Router();
  router.use(protect, requireAdmin);

  router.post('/test-connection', async (req, res) => {
    let pool: sql.ConnectionPool | undefined;
    try {
      const source = readConfig(req.body || {});
      pool = await new sql.ConnectionPool(sqlConfig(source)).connect();
      const result = await pool.request().query<{ databaseName: string; serverName: string }>(
        'SELECT DB_NAME() AS databaseName, @@SERVERNAME AS serverName;',
      );
      return res.json({ success: true, data: result.recordset[0], message: 'HospitalBooks connection successful.' });
    } catch (error) {
      return res.status(400).json({ success: false, message: error instanceof Error ? error.message : 'Connection failed.' });
    } finally {
      await pool?.close().catch(() => undefined);
    }
  });

  router.post('/preview', async (req, res) => {
    let pool: sql.ConnectionPool | undefined;
    try {
      const source = readConfig(req.body || {});
      pool = await new sql.ConnectionPool(sqlConfig(source)).connect();
      const schemaClause = source.schema ? 'AND s.name = @schemaName' : '';
      const result = await pool.request()
        .input('schemaName', sql.NVarChar(128), source.schema || null)
        .query<{ schemaName: string; tableName: string; rowCount: string }>(`
          SELECT s.name AS schemaName, t.name AS tableName,
            CONVERT(varchar(30), COALESCE(SUM(ps.row_count), 0)) AS rowCount
          FROM sys.tables t
          JOIN sys.schemas s ON s.schema_id = t.schema_id
          LEFT JOIN sys.dm_db_partition_stats ps
            ON ps.object_id = t.object_id AND ps.index_id IN (0, 1)
          WHERE t.is_ms_shipped = 0 ${schemaClause}
          GROUP BY s.name, t.name
          ORDER BY s.name, t.name;
        `);
      const estimatedRows = result.recordset.reduce((total, row) => total + BigInt(row.rowCount || '0'), 0n);
      return res.json({
        success: true,
        data: {
          sourceServer: source.server,
          sourceDatabase: source.database,
          tables: result.recordset,
          tableCount: result.recordset.length,
          estimatedRows: estimatedRows.toString(),
          estimateOnly: true,
        },
        message: 'Read-only source preview completed. No records were written.',
      });
    } catch (error) {
      return res.status(400).json({ success: false, message: error instanceof Error ? error.message : 'Preview failed.' });
    } finally {
      await pool?.close().catch(() => undefined);
    }
  });

  router.post('/archive', async (req, res) => {
    let source: SourceConfig;
    try {
      source = readConfig(req.body || {});
    } catch (error) {
      return res.status(400).json({ success: false, message: error instanceof Error ? error.message : 'Invalid source details.' });
    }
    const slug = safeSlug(source.facilitySlug || source.facilityName || '');
    const runKey = String(req.body?.runKey || '').trim();
    if (!slug) return res.status(400).json({ success: false, message: 'Enter a facility name or facility code before archiving.' });
    if (!/^[a-z0-9-]{8,120}$/.test(runKey) || !runKey.startsWith(slug + '-')) {
      return res.status(400).json({ success: false, message: 'The archive run key must start with the facility code and contain only lowercase letters, numbers and hyphens.' });
    }
    if (req.body?.confirmArchive !== true) {
      return res.status(400).json({ success: false, message: 'Explicit archive confirmation is required.' });
    }
    const activeKey = source.database + ':' + runKey;
    if (activeArchives.has(activeKey)) {
      return res.status(409).json({ success: false, message: 'This archive run is already running.' });
    }

    await prisma.legacyArchiveRun.upsert({
      where: { sourceSystem_sourceDatabase_runKey: { sourceSystem: 'sqlserver', sourceDatabase: source.database, runKey } },
      create: { sourceSystem: 'sqlserver', sourceServer: source.server, sourceDatabase: source.database, runKey, status: 'starting' },
      update: { sourceServer: source.server, status: 'starting', errorMessage: null, completedAt: null },
    });

    const cli = path.resolve(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const script = path.resolve(process.cwd(), 'src', 'scripts', 'archiveLegacySqlServer.ts');
    const child = spawn(process.execPath, [cli, script, '--execute', '--run-key=' + runKey], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        LEGACY_SQLSERVER_SERVER: source.server,
        LEGACY_SQLSERVER_DATABASE: source.database,
        LEGACY_SQLSERVER_USER: source.username,
        LEGACY_SQLSERVER_PASSWORD: source.password,
        LEGACY_SQLSERVER_PORT: String(source.port || 1433),
        LEGACY_SQLSERVER_SCHEMA: source.schema || '',
        LEGACY_SQLSERVER_ENCRYPT: String(source.encrypt === true),
        LEGACY_SQLSERVER_TRUST_CERT: String(source.trustServerCertificate !== false),
      },
      windowsHide: true,
      stdio: 'ignore',
    });
    activeArchives.set(activeKey, child);
    child.once('exit', (code) => {
      activeArchives.delete(activeKey);
      if (code !== 0) {
        void prisma.legacyArchiveRun.updateMany({
          where: { sourceSystem: 'sqlserver', sourceDatabase: source.database, runKey, status: { not: 'completed' } },
          data: { status: 'failed', errorMessage: `Archive process exited with code ${code}.` },
        });
      }
    });
    child.once('error', (error) => {
      activeArchives.delete(activeKey);
      void prisma.legacyArchiveRun.updateMany({
        where: { sourceSystem: 'sqlserver', sourceDatabase: source.database, runKey },
        data: { status: 'failed', errorMessage: error.message },
      });
    });
    return res.status(202).json({
      success: true,
      data: { runKey, sourceDatabase: source.database, status: 'starting' },
      message: 'Archive started. Track progress in Migration History.',
    });
  });

  router.get('/runs/:runKey', async (req, res) => {
    const runKey = String(req.params.runKey || '');
    const sourceDatabase = String(req.query.database || '');
    if (!runKey || !sourceDatabase) return res.status(400).json({ success: false, message: 'Archive run key and source database are required.' });
    const run = await prisma.legacyArchiveRun.findFirst({
      where: { runKey, sourceDatabase },
      include: { tables: { select: { status: true, expectedCount: true, archivedCount: true, errorMessage: true } } },
    });
    if (!run) return res.status(404).json({ success: false, message: 'Archive run has not registered in Veridian yet.' });
    const totalTables = run.tables.length;
    const completedTables = run.tables.filter(table => table.status === 'completed').length;
    const failedTables = run.tables.filter(table => table.status === 'failed').length;
    const archivedRows = run.tables.reduce((total, table) => total + table.archivedCount, 0n);
    return res.json({
      success: true,
      data: {
        runKey: run.runKey, sourceServer: run.sourceServer, sourceDatabase: run.sourceDatabase,
        status: run.status, startedAt: run.startedAt, completedAt: run.completedAt, errorMessage: run.errorMessage,
        totalTables, completedTables, failedTables, archivedRows: archivedRows.toString(),
      },
    });
  });

  return router;
}
