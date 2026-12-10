import 'dotenv/config';
import sql from 'mssql';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const TABLES = [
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

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

async function main() {
  const schema = process.env.LEGACY_SQLSERVER_SCHEMA || 'dbo';
  const database = required('LEGACY_SQLSERVER_DATABASE');
  const batchKey = process.env.LEGACY_IMPORT_BATCH_KEY || new Date().toISOString().slice(0, 10);
  const pool = await sql.connect({
    server: required('LEGACY_SQLSERVER_SERVER'),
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

  let failures = 0;
  try {
    console.log(`VERIFYING LEGACY SERVICE STAGING: ${database}.${schema}; batch=${batchKey}`);
    for (const table of TABLES) {
      const source = await pool.request().query<{ total: number }>(
        `SELECT COUNT_BIG(*) AS total FROM [${schema.replace(/]/g, ']]')}].[${table.replace(/]/g, ']]')}];`,
      );
      const sourceCount = Number(source.recordset[0].total);
      const [stagedCount, batch] = await Promise.all([
        prisma.legacyImportRecord.count({
          where: { sourceSystem: 'sqlserver', sourceDatabase: database, sourceSchema: schema, sourceTable: table },
        }),
        prisma.legacyImportBatch.findUnique({
          where: {
            sourceSystem_sourceDatabase_sourceSchema_sourceTable_batchKey: {
              sourceSystem: 'sqlserver', sourceDatabase: database, sourceSchema: schema, sourceTable: table, batchKey,
            },
          },
          select: { status: true, expectedCount: true, importedCount: true, errorMessage: true },
        }),
      ]);
      const ok = sourceCount === stagedCount && batch?.status === 'imported'
        && batch.expectedCount === sourceCount && batch.importedCount === sourceCount;
      if (!ok) failures += 1;
      console.log(`${ok ? 'PASS' : 'FAIL'} ${table}: source=${sourceCount}, staged=${stagedCount}, batch=${batch?.status ?? 'missing'}, expected=${batch?.expectedCount ?? 'n/a'}, imported=${batch?.importedCount ?? 'n/a'}`);
      if (batch?.errorMessage) console.log(`  batch error: ${batch.errorMessage}`);
    }
    if (failures) throw new Error(`${failures} table(s) failed reconciliation. Review the output before proceeding.`);
    console.log('PASS: all 16 service-staging tables reconcile. Operational HMS tables were not checked or modified.');
  } finally {
    await pool.close();
  }
}

main()
  .catch(error => {
    console.error('Legacy migration verification failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
