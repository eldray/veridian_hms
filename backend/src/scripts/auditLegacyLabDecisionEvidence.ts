import 'dotenv/config';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';
const SOURCE_SCHEMA = 'dbo';
// Default to the latest completed recopy; pass --run-key=<key> to audit another snapshot.
const RUN_KEY = process.argv.find(arg => arg.startsWith('--run-key='))?.slice('--run-key='.length)
  ?? 'hospitalbooks-recopy-2026-12-17';
const SOURCE_CODES = new Set([
  'HINVES08', // Creatinine / RFT
  'HINVES10', // LFT
  'HINVES02', // MCV / administrator-directed HB mapping
  'HINVES39', // Electrolytes
  'INVE64D',  // Hepatitis B Profile
  'INVE24D',  // BUE & Creatinine
  'HINVES09', // Hepatitis B Screening (service 614)
]);

type Obj = Record<string, unknown>;
function obj(value: Prisma.JsonValue | null | undefined): Obj {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Obj : {};
}
function pick(value: Obj, keys: string[]): unknown {
  for (const key of keys) if (value[key] !== null && value[key] !== undefined) return value[key];
  return null;
}
function str(value: unknown): string | null {
  return value === null || value === undefined || String(value).trim() === '' ? null : String(value).trim();
}
function int(value: unknown): number | null {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

async function main() {
  const tables = await prisma.legacyArchiveTable.findMany({
    where: {
      sourceSchema: SOURCE_SCHEMA,
      sourceTable: { in: ['Service_List', 'Attendance_Service', 'service_result_templates', 'attendance_service_results'] },
      run: { is: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, runKey: RUN_KEY, status: 'completed' } },
    },
    select: { id: true, sourceTable: true, expectedCount: true, archivedCount: true, status: true },
  });
  const table = (name: string) => tables.find(t => t.sourceTable.toLowerCase() === name.toLowerCase());
  const serviceTable = table('Service_List');
  const attendanceTable = table('Attendance_Service');
  const templateTable = table('service_result_templates');
  const resultTable = table('attendance_service_results');
  if (![serviceTable, attendanceTable, templateTable, resultTable].every(t => t && t.status === 'completed')) {
    throw new Error('Required completed archive tables are missing. No data changed.');
  }

  const [services, attendance, templates, results] = await Promise.all([
    prisma.legacyArchiveRow.findMany({ where: { tableId: serviceTable!.id }, select: { payload: true } }),
    prisma.legacyArchiveRow.findMany({ where: { tableId: attendanceTable!.id }, select: { payload: true } }),
    prisma.legacyArchiveRow.findMany({ where: { tableId: templateTable!.id }, select: { payload: true } }),
    prisma.legacyArchiveRow.findMany({ where: { tableId: resultTable!.id }, select: { payload: true } }),
  ]);

  const wanted = new Map<number, { code: string; description: string | null }>();
  for (const row of services) {
    const p = obj(row.payload);
    const code = str(pick(p, ['Code', 'code']));
    const id = int(pick(p, ['Service_ID', 'service_id', 'ServiceId']));
    if (id !== null && code && SOURCE_CODES.has(code)) {
      wanted.set(id, { code, description: str(pick(p, ['Description', 'description'])) });
    }
  }
  const templateById = new Map<string, { ownerId: number | null; label: string | null; unit: string | null; normal: string | null }>();
  for (const row of templates) {
    const p = obj(row.payload);
    const id = str(pick(p, ['template_id', 'Template_ID', 'TemplateId']));
    if (!id) continue;
    templateById.set(id, {
      ownerId: int(pick(p, ['service_id', 'Service_ID', 'ServiceId'])),
      label: str(pick(p, ['description', 'Description', 'name', 'Name'])),
      unit: str(pick(p, ['units', 'Units', 'unit', 'Unit'])),
      normal: str(pick(p, ['normal', 'Normal', 'normal_range', 'NormalRange'])),
    });
  }
  const attendanceToService = new Map<string, number>();
  const attendanceCounts = new Map<number, number>();
  for (const row of attendance) {
    const p = obj(row.payload);
    const id = int(pick(p, ['Service_ID', 'service_id', 'ServiceId']));
    const asid = str(pick(p, ['Attendance_Service_ID', 'attendance_service_id', 'AttendanceServiceId']));
    if (id === null || !wanted.has(id) || !asid) continue;
    attendanceToService.set(asid, id);
    attendanceCounts.set(id, (attendanceCounts.get(id) ?? 0) + 1);
  }
  const grouped = new Map<number, Map<string, { count: number; samples: Map<string, number> }>>();
  for (const row of results) {
    const p = obj(row.payload);
    const asid = str(pick(p, ['attendance_service_id', 'Attendance_Service_ID', 'AttendanceServiceId']));
    const id = asid ? attendanceToService.get(asid) : undefined;
    if (id === undefined) continue;
    const tid = str(pick(p, ['template_id', 'Template_ID', 'TemplateId'])) ?? 'UNLINKED';
    const value = str(pick(p, ['result', 'Result', 'value', 'Value', 'result_value', 'Result_Value']));
    const byTemplate = grouped.get(id) ?? new Map();
    const item = byTemplate.get(tid) ?? { count: 0, samples: new Map<string, number>() };
    item.count++;
    if (value) item.samples.set(value, (item.samples.get(value) ?? 0) + 1);
    byTemplate.set(tid, item);
    grouped.set(id, byTemplate);
  }

  const output = [...wanted.entries()].sort((a,b)=>a[0]-b[0]).map(([id, service]) => ({
    serviceId: id,
    sourceCode: service.code,
    description: service.description,
    attendanceServiceRows: attendanceCounts.get(id) ?? 0,
    resultRows: [...(grouped.get(id)?.values() ?? [])].reduce((n,v)=>n+v.count,0),
    templates: [...(grouped.get(id) ?? new Map()).entries()].map(([templateId, data]) => {
      const t = templateById.get(templateId);
      return {
        templateId,
        label: t?.label ?? 'UNRESOLVED TEMPLATE',
        ownerServiceId: t?.ownerId ?? null,
        unit: t?.unit ?? null,
        normalRange: t?.normal ?? null,
        resultRows: data.count,
        commonValues: [...data.samples.entries()].sort((a,b)=>b[1]-a[1]).slice(0,12).map(([value,count])=>({value,count})),
      };
    }).sort((a,b)=>a.templateId.localeCompare(b.templateId)),
    ownedTemplatesWithoutResults: [...templateById.entries()]
      .filter(([templateId,t])=>t.ownerId===id && !(grouped.get(id)?.has(templateId)))
      .map(([templateId,t])=>({templateId,label:t.label,unit:t.unit,normalRange:t.normal})),
  }));
  console.log('LEGACY LAB DECISION EVIDENCE (READ ONLY)');
  console.log(JSON.stringify({
    sourceCodes: [...SOURCE_CODES],
    archiveCounts: [serviceTable,attendanceTable,templateTable,resultTable].map(t=>({table:t!.sourceTable,archivedCount:t!.archivedCount,expectedCount:t!.expectedCount})),
    services: output,
  }, (_key, value) => typeof value === 'bigint' ? value.toString() : value, 2));
}
main().catch(error=>{console.error('Unable to audit legacy lab decision evidence:',error);process.exitCode=1;}).finally(async()=>{await prisma.$disconnect();});
