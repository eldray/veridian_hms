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

  try {
    console.log(`READ-ONLY LEGACY MIGRATION PREVIEW: ${database}.${schema}`);
    console.log('Scope: 16 legacy service-related tables only. No data will be written.');
    let sourceTotal = 0;
    let stagedTotal = 0;
    for (const table of TABLES) {
      const source = await pool.request().query<{ total: number }>(
        `SELECT COUNT_BIG(*) AS total FROM [${schema.replace(/]/g, ']]')}].[${table.replace(/]/g, ']]')}];`,
      );
      const sourceCount = Number(source.recordset[0].total);
      const stagedCount = await prisma.legacyImportRecord.count({
        where: { sourceSystem: 'sqlserver', sourceDatabase: database, sourceSchema: schema, sourceTable: table },
      });
      sourceTotal += sourceCount;
      stagedTotal += stagedCount;
      console.log(`${table}: source=${sourceCount}, already staged=${stagedCount}, remaining approximately=${Math.max(0, sourceCount - stagedCount)}`);
    }
    console.log(`TOTAL: source=${sourceTotal}, staged=${stagedTotal}, remaining approximately=${Math.max(0, sourceTotal - stagedTotal)}`);
    console.log('Preview complete. No source or target records were changed.');
  } finally {
    await pool.close();
  }
}

main()
  .catch(error => {
    console.error('Legacy migration preview failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
