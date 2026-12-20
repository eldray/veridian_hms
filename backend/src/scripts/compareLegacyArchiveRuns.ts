import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';
const SOURCE_SCHEMA = 'dbo';
const TABLES = ['Service_List', 'service_result_templates', 'service_result_options', 'Attendance_Service'] as const;
type Payload = Record<string, unknown>;

function arg(name: string): string | null {
  const value = process.argv.find(item => item.startsWith(`--${name}=`));
  return value ? value.slice(name.length + 3).trim() || null : null;
}
function object(value: Prisma.JsonValue): Payload {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Payload : {};
}
function first(payload: Payload, keys: string[]): unknown {
  for (const key of keys) {
    const value = payload[key];
    if (value !== null && value !== undefined && String(value).trim() !== '') return value;
  }
  return null;
}
function intValue(value: unknown): number | null {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}
function textValue(value: unknown): string | null {
  return value === null || value === undefined || String(value).trim() === '' ? null : String(value).trim();
}
function sorted(values: string[]): string[] { return [...values].sort(); }

async function loadSnapshot(runKey: string) {
  const run = await prisma.legacyArchiveRun.findUnique({
    where: { sourceSystem_sourceDatabase_runKey: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, runKey } },
    include: { tables: { where: { sourceSchema: SOURCE_SCHEMA, sourceTable: { in: [...TABLES] } } } },
  });
  if (!run || run.status !== 'completed') throw new Error(`Archive run "${runKey}" is missing or not completed.`);
  const tableRows = await Promise.all(TABLES.map(async name => {
    const table = run.tables.find(item => item.sourceTable.toLowerCase() === name.toLowerCase());
    if (!table || table.status !== 'completed') throw new Error(`Archive run "${runKey}" is missing completed table ${name}.`);
    const rows = await prisma.legacyArchiveRow.findMany({
      where: { tableId: table.id },
      select: { sourcePrimaryKey: true, recordHash: true, payload: true },
    });
    return [name, rows] as const;
  }));
  return { runKey, tables: new Map(tableRows) };
}

function compareKeyed<T>(
  before: Map<string, T[]>,
  after: Map<string, T[]>,
  hashOf: (value: T) => string,
) {
  const added: string[] = [];
  const removed: string[] = [];
  const changed: string[] = [];
  for (const key of after.keys()) {
    if (!before.has(key)) added.push(key);
    else if (JSON.stringify(sorted(after.get(key)!.map(hashOf))) !== JSON.stringify(sorted(before.get(key)!.map(hashOf)))) changed.push(key);
  }
  for (const key of before.keys()) if (!after.has(key)) removed.push(key);
  return { added: added.sort(), removed: removed.sort(), changed: changed.sort() };
}

async function main() {
  const fromKey = arg('from-run-key');
  const toKey = arg('to-run-key');
  if (!fromKey || !toKey || fromKey === toKey) {
    throw new Error('Supply two different completed snapshots using --from-run-key=<older> --to-run-key=<newer>.');
  }
  const [before, after] = await Promise.all([loadSnapshot(fromKey), loadSnapshot(toKey)]);
  const beforeServices = before.tables.get('Service_List')!;
  const afterServices = after.tables.get('Service_List')!;
  const beforeTemplates = before.tables.get('service_result_templates')!;
  const afterTemplates = after.tables.get('service_result_templates')!;
  const beforeOptions = before.tables.get('service_result_options')!;
  const afterOptions = after.tables.get('service_result_options')!;
  const beforeAttendance = before.tables.get('Attendance_Service')!;
  const afterAttendance = after.tables.get('Attendance_Service')!;

  const serviceRows = (rows: typeof beforeServices) => {
    const map = new Map<string, typeof rows>();
    for (const row of rows) {
      const payload = object(row.payload);
      const id = intValue(first(payload, ['Service_ID', 'ServiceId', 'service_id'])) ?? intValue(row.sourcePrimaryKey);
      if (id === null) continue;
      map.set(String(id), [...(map.get(String(id)) ?? []), row]);
    }
    return map;
  };
  const templateRows = (rows: typeof beforeTemplates) => {
    const map = new Map<string, typeof rows>();
    for (const row of rows) {
      const payload = object(row.payload);
      const id = textValue(first(payload, ['template_id', 'Template_ID', 'TemplateId', 'result_template_id', 'ResultTemplateId'])) ?? row.sourcePrimaryKey;
      if (!id) continue;
      map.set(id, [...(map.get(id) ?? []), row]);
    }
    return map;
  };
  const serviceBefore = serviceRows(beforeServices);
  const serviceAfter = serviceRows(afterServices);
  const templateBefore = templateRows(beforeTemplates);
  const templateAfter = templateRows(afterTemplates);
  const serviceDiff = compareKeyed(serviceBefore, serviceAfter, row => row.recordHash);
  const templateDiff = compareKeyed(templateBefore, templateAfter, row => row.recordHash);

  const describeServices = (ids: string[]) => ids.map(id => {
    const row = (serviceAfter.get(id) ?? serviceBefore.get(id) ?? [])[0];
    const payload = row ? object(row.payload) : {};
    return {
      serviceId: id,
      code: textValue(first(payload, ['Service_Code', 'ServiceCode', 'Code', 'code', 'service_code'])),
      description: textValue(first(payload, ['Service_Description', 'Service_Name', 'Description', 'Name', 'service_description'])),
    };
  });

  const optionBefore = new Map<string, typeof beforeOptions>();
  const optionAfter = new Map<string, typeof afterOptions>();
  for (const row of beforeOptions) {
    const key = row.sourcePrimaryKey ?? `hash:${row.recordHash}`;
    optionBefore.set(key, [...(optionBefore.get(key) ?? []), row]);
  }
  for (const row of afterOptions) {
    const key = row.sourcePrimaryKey ?? `hash:${row.recordHash}`;
    optionAfter.set(key, [...(optionAfter.get(key) ?? []), row]);
  }
  const optionDiff = compareKeyed(optionBefore, optionAfter, row => row.recordHash);

  const usage = (rows: typeof beforeAttendance) => {
    const counts = new Map<number, number>();
    for (const row of rows) {
      const payload = object(row.payload);
      const serviceId = intValue(first(payload, ['Service_ID', 'ServiceId', 'service_id']));
      if (serviceId !== null) counts.set(serviceId, (counts.get(serviceId) ?? 0) + 1);
    }
    return counts;
  };
  const usageBefore = usage(beforeAttendance);
  const usageAfter = usage(afterAttendance);
  const usageChanges = [...new Set([...usageBefore.keys(), ...usageAfter.keys()])]
    .map(serviceId => {
      const sourceRow = (serviceAfter.get(String(serviceId)) ?? serviceBefore.get(String(serviceId)) ?? [])[0];
      const sourcePayload = sourceRow ? object(sourceRow.payload) : {};
      return {
        serviceId,
        code: textValue(first(sourcePayload, ['Service_Code', 'ServiceCode', 'Code', 'code', 'service_code'])),
        description: textValue(first(sourcePayload, ['Service_Description', 'Service_Name', 'Description', 'Name', 'service_description'])),
        olderTransactions: usageBefore.get(serviceId) ?? 0,
        newerTransactions: usageAfter.get(serviceId) ?? 0,
        difference: (usageAfter.get(serviceId) ?? 0) - (usageBefore.get(serviceId) ?? 0),
      };
    })
    .filter(item => item.difference !== 0)
    .sort((a, b) => b.difference - a.difference || a.serviceId - b.serviceId);
  const newlyUsedServiceIds = usageChanges.filter(item => item.olderTransactions === 0 && item.newerTransactions > 0).map(item => item.serviceId);

  const report = {
    generatedAt: new Date().toISOString(),
    comparison: { olderRunKey: fromKey, newerRunKey: toKey },
    archiveRowCounts: {
      older: Object.fromEntries(TABLES.map(name => [name, before.tables.get(name)!.length])),
      newer: Object.fromEntries(TABLES.map(name => [name, after.tables.get(name)!.length])),
    },
    serviceDefinitions: {
      added: describeServices(serviceDiff.added),
      removed: describeServices(serviceDiff.removed),
      changed: describeServices(serviceDiff.changed),
    },
    resultTemplates: {
      addedIds: templateDiff.added,
      removedIds: templateDiff.removed,
      changedIds: templateDiff.changed,
    },
    resultOptions: {
      addedRows: optionDiff.added.length,
      removedRows: optionDiff.removed.length,
      changedRows: optionDiff.changed.length,
      addedKeys: optionDiff.added.slice(0, 100),
      removedKeys: optionDiff.removed.slice(0, 100),
      changedKeys: optionDiff.changed.slice(0, 100),
      keyListTruncated: optionDiff.added.length > 100 || optionDiff.removed.length > 100 || optionDiff.changed.length > 100,
    },
    attendanceServiceUsage: {
      olderRows: beforeAttendance.length,
      newerRows: afterAttendance.length,
      servicesWithTransactionsOlder: usageBefore.size,
      servicesWithTransactionsNewer: usageAfter.size,
      newlyUsedServiceIds,
      changedCounts: usageChanges,
    },
    safety: 'READ-ONLY. Compares only archived Service_List, service_result_templates, service_result_options and Attendance_Service rows. Does not export patient or attendance identifiers, result values, or other clinical content. Does not modify archive, mappings, catalogue or operational HMS records.',
  };

  const outDir = resolve(process.cwd(), 'tmp');
  await mkdir(outDir, { recursive: true });
  const outputPath = resolve(outDir, `legacy-archive-comparison-${fromKey}-to-${toKey}.json`);
  await writeFile(outputPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log('LEGACY ARCHIVE SNAPSHOT COMPARISON (READ ONLY)');
  console.log(JSON.stringify({
    outputPath,
    comparison: report.comparison,
    archiveRowCounts: report.archiveRowCounts,
    serviceDefinitions: {
      added: report.serviceDefinitions.added.length,
      removed: report.serviceDefinitions.removed.length,
      changed: report.serviceDefinitions.changed.length,
      addedDetails: report.serviceDefinitions.added,
      removedDetails: report.serviceDefinitions.removed,
      changedDetails: report.serviceDefinitions.changed,
    },
    resultTemplates: {
      added: report.resultTemplates.addedIds.length,
      removed: report.resultTemplates.removedIds.length,
      changed: report.resultTemplates.changedIds.length,
      addedIds: report.resultTemplates.addedIds,
      removedIds: report.resultTemplates.removedIds,
      changedIds: report.resultTemplates.changedIds,
    },
    resultOptions: {
      addedRows: report.resultOptions.addedRows,
      removedRows: report.resultOptions.removedRows,
      changedRows: report.resultOptions.changedRows,
    },
    attendanceServiceUsage: report.attendanceServiceUsage,
  }, null, 2));
  console.log('No source, archive, mapping, catalogue or operational HMS records were modified.');
}

main().catch(error => {
  console.error('Legacy archive comparison failed:', error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
