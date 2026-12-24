import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sql from 'mssql';

/**
 * READ-ONLY. Exports the SQL text of the legacy database's triggers, functions,
 * stored procedures and views (object definitions only, no row data) and
 * aggregate date ranges / yearly counts for the core tables.
 *
 * Output: backend/tmp/legacy-definitions-<stamp>/ (tmp/ is git-ignored).
 * Review the files, then copy what is needed into docs/legacy/hospitalbooks-discovery/.
 */

type ModuleRow = { schemaName: string; objectName: string; objectType: string; parentTable: string | null; isDisabled: boolean | null; definition: string | null };

// [schema, table, date column]. Only MIN/MAX/COUNT are read, never row contents.
const DATE_TARGETS: Array<[string, string, string]> = [
  ['dbo', 'Patients', 'Enroll_Dt'],
  ['dbo', 'Patients', 'Create_Dt'],
  ['dbo', 'Patient_Cards', 'Create_Dt'],
  ['dbo', 'Attendance', 'Start_Dt'],
  ['dbo', 'Attendance', 'Create_Dt'],
  ['dbo', 'Attendance_Diagnosis', 'Diagnosis_Dt'],
  ['dbo', 'Attendance_Service', 'Service_Dt'],
  ['dbo', 'attendance_service_results', 'result_dt'],
  ['dbo', 'attendance_product_requests', 'request_date'],
  ['dbo', 'attendance_drug_admin', 'admin_dt'],
  ['dbo', 'attendance_nurse_notes', 'note_dt'],
  ['dbo', 'attendance_symptoms', 'created_on'],
  ['dbo', 'CashPostingTable', 'PostingDate'],
  ['dbo', 'Patient_Pmt_History', 'Payment_Dt'],
  ['dbo', 'nhis_claims', 'claimdate'],
  ['dbo', 'Invoice', 'Submited_Dt'],
];
const YEARLY_TARGETS: Array<[string, string, string]> = [
  ['dbo', 'Attendance', 'Start_Dt'],
  ['dbo', 'Patients', 'Enroll_Dt'],
  ['dbo', 'CashPostingTable', 'PostingDate'],
];

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}
const q = (v: string) => `[${v.replace(/]/g, ']]')}]`;
const safeFile = (v: string) => v.replace(/[^A-Za-z0-9_.-]/g, '_');

async function main() {
  const database = required('LEGACY_SQLSERVER_DATABASE');
  const server = required('LEGACY_SQLSERVER_SERVER');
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
    requestTimeout: 300000,
  });

  try {
    console.log(`READ-ONLY LEGACY DEFINITIONS EXPORT: ${server}/${database}`);
    console.log('Reads object definitions and aggregate date ranges only. No row contents are exported.');

    const modules = await pool.request().query<any>(`
      SELECT s.name AS schemaName, o.name AS objectName, o.type_desc AS objectType,
        pt.name AS parentTable, tr.is_disabled AS isDisabled, m.definition AS definition
      FROM sys.objects o
      INNER JOIN sys.schemas s ON s.schema_id = o.schema_id
      LEFT JOIN sys.sql_modules m ON m.object_id = o.object_id
      LEFT JOIN sys.triggers tr ON tr.object_id = o.object_id
      LEFT JOIN sys.objects pt ON pt.object_id = o.parent_object_id
      WHERE o.is_ms_shipped = 0
        AND o.type IN ('TR', 'FN', 'IF', 'TF', 'P', 'V')
      ORDER BY o.type_desc, s.name, o.name;
    `);
    const rows = modules.recordset as ModuleRow[];

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outDir = path.resolve(process.cwd(), 'tmp', `legacy-definitions-${stamp}`);
    await mkdir(outDir, { recursive: true });

    const groups: Record<string, ModuleRow[]> = {};
    const encrypted: string[] = [];
    for (const r of rows) {
      const group =
        r.objectType === 'SQL_TRIGGER' ? 'triggers'
        : r.objectType === 'SQL_STORED_PROCEDURE' ? 'procedures'
        : r.objectType === 'VIEW' ? 'views'
        : 'functions';
      (groups[group] ||= []).push(r);
      if (!r.definition) encrypted.push(`${r.schemaName}.${r.objectName}`);
    }
    for (const [group, list] of Object.entries(groups)) {
      const body = list
        .map((r) => {
          const header = `-- ===== ${r.objectType}: ${r.schemaName}.${r.objectName}` +
            (r.parentTable ? ` ON ${r.parentTable}` : '') +
            (r.isDisabled ? ' (DISABLED)' : '') + ' =====';
          return `${header}\n${r.definition ?? '-- definition not available (encrypted or no permission)'}\nGO\n`;
        })
        .join('\n');
      await writeFile(path.join(outDir, `${group}.sql`), body, 'utf8');
      console.log(`Exported ${list.length} ${group} -> ${safeFile(group)}.sql`);
    }
    if (encrypted.length) {
      await writeFile(path.join(outDir, 'definitions-unavailable.txt'), encrypted.join('\n'), 'utf8');
      console.log(`${encrypted.length} object(s) had no readable definition (see definitions-unavailable.txt).`);
    }

    const dateLines = ['SchemaName\tTableName\tDateColumn\tNonNullRows\tMinDate\tMaxDate\tNote'];
    for (const [schema, table, column] of DATE_TARGETS) {
      try {
        const res = await pool.request().query<any>(
          `SELECT COUNT(${q(column)}) AS n, MIN(${q(column)}) AS minDt, MAX(${q(column)}) AS maxDt FROM ${q(schema)}.${q(table)};`,
        );
        const r = res.recordset[0];
        dateLines.push([schema, table, column, r.n, r.minDt ? new Date(r.minDt).toISOString() : '', r.maxDt ? new Date(r.maxDt).toISOString() : '', ''].join('\t'));
      } catch (error) {
        dateLines.push([schema, table, column, '', '', '', `failed: ${(error as Error).message.replace(/\s+/g, ' ')}`].join('\t'));
      }
    }
    await writeFile(path.join(outDir, 'date-ranges.tsv'), dateLines.join('\n') + '\n', 'utf8');
    console.log('Exported date-ranges.tsv');

    const yearLines = ['SchemaName\tTableName\tDateColumn\tYear\tRows'];
    for (const [schema, table, column] of YEARLY_TARGETS) {
      try {
        const res = await pool.request().query<any>(
          `SELECT YEAR(${q(column)}) AS yr, COUNT(*) AS n FROM ${q(schema)}.${q(table)} GROUP BY YEAR(${q(column)}) ORDER BY YEAR(${q(column)});`,
        );
        for (const r of res.recordset as Array<{ yr: number | null; n: number }>) {
          yearLines.push([schema, table, column, r.yr ?? 'NULL', r.n].join('\t'));
        }
      } catch (error) {
        yearLines.push([schema, table, column, `failed: ${(error as Error).message.replace(/\s+/g, ' ')}`, ''].join('\t'));
      }
    }
    await writeFile(path.join(outDir, 'yearly-counts.tsv'), yearLines.join('\n') + '\n', 'utf8');
    console.log('Exported yearly-counts.tsv');

    console.log(`Output folder: ${path.relative(process.cwd(), outDir)}`);
    console.log('Done. No source or Veridian records were modified.');
  } finally {
    await pool.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
