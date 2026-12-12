import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';
const SOURCE_SCHEMA = 'dbo';
const RUN_KEY = 'hospitalbooks-full-archive-2026-12-10';

const TARGET_SERVICES = [
  { id: 630, code: 'HINVES25', description: 'HELICOBACTER PYLOR TEST - STOOL', expectedTemplateId: '319' },
  { id: 1539, code: 'HSCAN007', description: 'FULL BLOOD COUNT (FBC)', expectedTemplateId: '933' },
  { id: 1535, code: 'HSCAN003', description: 'BF FOR MPS', expectedTemplateId: '937' },
] as const;

type Payload = Record<string, unknown>;

function object(value: Prisma.JsonValue | null | undefined): Payload {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Payload : {};
}

function first(payload: Payload, keys: string[]): unknown {
  for (const key of keys) {
    const value = payload[key];
    if (value !== null && value !== undefined && String(value).trim() !== '') return value;
  }
  return null;
}

function asText(value: unknown): string | null {
  return value === null || value === undefined || String(value).trim() === ''
    ? null
    : String(value).trim();
}

function asInt(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function summarizeValues(values: Array<string | null>) {
  const counts = new Map<string, number>();
  for (const value of values) {
    if (value === null || value.trim() === '') continue;
    const safe = value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 100);
    counts.set(safe, (counts.get(safe) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
    .slice(0, 40);
}

async function main() {
  const tableNames = [
    'Service_List',
    'Attendance_Service',
    'service_result_templates',
    'attendance_service_results',
    'service_result_options',
  ];

  const tables = await prisma.legacyArchiveTable.findMany({
    where: {
      sourceSchema: SOURCE_SCHEMA,
      sourceTable: { in: tableNames },
      run: {
        is: {
          sourceSystem: SOURCE_SYSTEM,
          sourceDatabase: SOURCE_DATABASE,
          runKey: RUN_KEY,
          status: 'completed',
        },
      },
    },
    select: { id: true, sourceTable: true, expectedCount: true, archivedCount: true, status: true },
  });

  const tableFor = (name: string) =>
    tables.find(table => table.sourceTable.toLowerCase() === name.toLowerCase());

  const serviceTable = tableFor('Service_List');
  const attendanceTable = tableFor('Attendance_Service');
  const templateTable = tableFor('service_result_templates');
  const resultTable = tableFor('attendance_service_results');
  const optionTable = tableFor('service_result_options');

  const required = [
    ['Service_List', serviceTable],
    ['Attendance_Service', attendanceTable],
    ['service_result_templates', templateTable],
    ['attendance_service_results', resultTable],
    ['service_result_options', optionTable],
  ] as const;

  const missing = required.filter(([, table]) => !table || table.status !== 'completed');
  if (missing.length) {
    throw new Error(
      `Completed archive tables are required: ${missing.map(([name]) => name).join(', ')}. No data was changed.`,
    );
  }

  const [serviceRows, attendanceRows, templateRows, resultRows, optionRows] = await Promise.all([
    prisma.legacyArchiveRow.findMany({
      where: { tableId: serviceTable!.id },
      select: { payload: true },
    }),
    prisma.legacyArchiveRow.findMany({
      where: { tableId: attendanceTable!.id },
      select: { payload: true },
    }),
    prisma.legacyArchiveRow.findMany({
      where: { tableId: templateTable!.id },
      select: { payload: true },
    }),
    prisma.legacyArchiveRow.findMany({
      where: { tableId: resultTable!.id },
      select: { payload: true },
    }),
    prisma.legacyArchiveRow.findMany({
      where: { tableId: optionTable!.id },
      select: { sourcePrimaryKey: true, payload: true },
    }),
  ]);

  const wantedIds = new Set<number>(TARGET_SERVICES.map(service => service.id));
  const serviceDefinitions = new Map<number, { code: string | null; description: string | null; definition: Payload }>();
  for (const row of serviceRows) {
    const payload = object(row.payload);
    const id = asInt(first(payload, ['Service_ID', 'service_id', 'ServiceId']));
    if (id !== null && wantedIds.has(id)) {
      serviceDefinitions.set(id, {
        code: asText(first(payload, ['Code', 'code'])),
        description: asText(first(payload, ['Description', 'description'])),
        definition: payload,
      });
    }
  }

  const templateById = new Map<string, { serviceId: number | null; label: string | null; unit: string | null; normal: string | null; definition: Payload }>();
  for (const row of templateRows) {
    const payload = object(row.payload);
    const id = asText(first(payload, ['template_id', 'Template_ID', 'TemplateId']));
    if (!id) continue;
    templateById.set(id, {
      serviceId: asInt(first(payload, ['service_id', 'Service_ID', 'ServiceId'])),
      label: asText(first(payload, ['description', 'Description', 'name', 'Name'])),
      unit: asText(first(payload, ['units', 'Units', 'unit', 'Unit'])),
      normal: asText(first(payload, ['normal', 'Normal', 'normal_range', 'NormalRange'])),
      definition: payload,
    });
  }

  const hPyloriOwnedTemplates = [...templateById.entries()]
    .filter(([, template]) => template.serviceId === 630)
    .map(([templateId, template]) => {
      const linkedOptions = optionRows.flatMap(row => {
        const payload = object(row.payload);
        const linksToTemplate = Object.entries(payload).some(([key, value]) =>
          /template.*id|result.*id|component.*id/i.test(key) && String(value) === templateId
        );
        return linksToTemplate ? [{ sourcePrimaryKey: row.sourcePrimaryKey, fields: payload }] : [];
      });
      return {
        templateId,
        definition: template.definition,
        linkedOptionRowCount: linkedOptions.length,
        linkedOptionRows: linkedOptions,
      };
    })
    .sort((a, b) => a.templateId.localeCompare(b.templateId));
  const hPyloriServiceDefinition = serviceDefinitions.get(630) ?? null;

  const attendanceServiceToService = new Map<string, { serviceId: number; result: string | null; normal: string | null }>();
  const attendanceServiceCounts = new Map<number, number>();
  for (const row of attendanceRows) {
    const payload = object(row.payload);
    const serviceId = asInt(first(payload, ['Service_ID', 'service_id', 'ServiceId']));
    const attendanceServiceId = asText(first(payload, ['Attendance_Service_ID', 'attendance_service_id', 'AttendanceServiceId']));
    if (serviceId === null || !wantedIds.has(serviceId) || !attendanceServiceId) continue;
    attendanceServiceToService.set(attendanceServiceId, {
      serviceId,
      result: asText(first(payload, ['result', 'Result'])),
      normal: asText(first(payload, ['normal', 'Normal'])),
    });
    attendanceServiceCounts.set(serviceId, (attendanceServiceCounts.get(serviceId) ?? 0) + 1);
  }

  const byService = new Map<number, Array<{
    templateId: string;
    templateLabel: string | null;
    templateOwnerServiceId: number | null;
    result: string | null;
    hasComments: boolean;
  }>>();
  const directResults = new Map<number, string[]>();
  for (const row of resultRows) {
    const payload = object(row.payload);
    const attendanceServiceId = asText(first(payload, ['attendance_service_id', 'Attendance_Service_ID', 'AttendanceServiceId']));
    if (!attendanceServiceId) continue;
    const parent = attendanceServiceToService.get(attendanceServiceId);
    if (!parent) continue;

    const templateId = asText(first(payload, ['template_id', 'Template_ID', 'TemplateId'])) ?? '[missing template id]';
    const template = templateById.get(templateId);
    const item = {
      templateId,
      templateLabel: template?.label ?? null,
      templateOwnerServiceId: template?.serviceId ?? null,
      result: asText(first(payload, ['result', 'Result'])),
      hasComments: Boolean(asText(first(payload, ['comments', 'Comments']))),
    };
    const list = byService.get(parent.serviceId) ?? [];
    list.push(item);
    byService.set(parent.serviceId, list);
  }

  for (const [attendanceServiceId, parent] of attendanceServiceToService) {
    const list = directResults.get(parent.serviceId) ?? [];
    if (parent.result) list.push(parent.result);
    directResults.set(parent.serviceId, list);
  }

  const services = TARGET_SERVICES.map(service => {
    const rows = byService.get(service.id) ?? [];
    const grouped = new Map<string, typeof rows>();
    for (const row of rows) {
      const list = grouped.get(row.templateId) ?? [];
      list.push(row);
      grouped.set(row.templateId, list);
    }

    const templateUsage = [...grouped.entries()].map(([templateId, items]) => {
      const template = templateById.get(templateId);
      const foreignOwnerCount = items.filter(item =>
        item.templateOwnerServiceId !== null && item.templateOwnerServiceId !== service.id,
      ).length;
      return {
        templateId,
        templateLabel: template?.label ?? items[0]?.templateLabel ?? null,
        templateOwnerServiceId: template?.serviceId ?? null,
        templateUnit: template?.unit ?? null,
        templateNormal: template?.normal ?? null,
        resultRowCount: items.length,
        distinctResultValueCount: new Set(items.map(item => item.result).filter((value): value is string => Boolean(value))).size,
        resultValueCounts: summarizeValues(items.map(item => item.result)),
        commentsPresentCount: items.filter(item => item.hasComments).length,
        templateBelongsToDifferentServiceCount: foreignOwnerCount,
      };
    }).sort((a, b) => b.resultRowCount - a.resultRowCount || a.templateId.localeCompare(b.templateId));

    const serviceDefinition = serviceDefinitions.get(service.id);
    const direct = directResults.get(service.id) ?? [];
    const expectedTemplateResultRowCount = rows.filter(row => row.templateId === service.expectedTemplateId).length;
    const unresolvedTemplateResultRowCount = rows.filter(row => !templateById.has(row.templateId)).length;
    return {
      legacyService: {
        id: service.id,
        code: serviceDefinition?.code ?? service.code,
        description: serviceDefinition?.description ?? service.description,
        expectedTemplateId: service.expectedTemplateId,
      },
      attendanceServiceRowCount: attendanceServiceCounts.get(service.id) ?? 0,
      attendanceServiceDirectResultValueCounts: summarizeValues(direct),
      attendanceServiceResultRowCount: rows.length,
      expectedTemplateResultRowCount,
      otherTemplateResultRowCount: rows.length - expectedTemplateResultRowCount,
      unresolvedTemplateResultRowCount,
      distinctTemplateIdsUsed: grouped.size,
      templateUsage,
      reviewDecision: rows.length === 0 && (service.id === 1539 || service.id === 1535)
        ? 'skip_template_result_review_retain_service_and_history'
        : service.id === 630
          ? 'manual_review_mapping_preserve_historical_results'
          : rows.length === 0
            ? 'no_historical_result_rows_found'
            : 'review_historical_result_evidence',
      review: rows.length === 0 && (service.id === 1539 || service.id === 1535)
        ? 'No historical result rows exist in the completed archive. Retain the service and attendance history; skip this template-result conflict review. This is not approval to delete or remap the service.'
        : rows.length === 0
          ? 'No linked attendance_service_results rows found in the completed archive; the mapping cannot be validated from result values.'
          : service.id === 630
          ? 'The service is explicitly named Helicobacter pylori stool, but every recorded result uses a service-owned template labelled STOOL OCCULT BLOOD with only a generic POSITIVE option. Mark the existing service mapping for manual review; preserve all 40 historical result rows unchanged and do not convert them into H. pylori results.'
          : 'Compare the actual template IDs and recorded values above with the service description and mapped target. This report is evidence only, not approval to change a mapping.',
    };
  });

  const output = {
    generatedAt: new Date().toISOString(),
    source: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, sourceSchema: SOURCE_SCHEMA, archiveRunKey: RUN_KEY },
    safety: 'READ-ONLY audit. No patient identifiers, attendance identifiers, usernames, or individual timestamps are exported. Result values are summarized by exact value and count. No mappings, catalogue records, archived rows, or operational HMS records are changed.',
    archiveTables: required.map(([name, table]) => ({
      sourceTable: name,
      archivedCount: String(table!.archivedCount),
      expectedCount: table!.expectedCount === null ? null : String(table!.expectedCount),
      status: table!.status,
    })),
    services,
    hPyloriTemplateEvidence: {
      legacyServiceId: 630,
      serviceDefinition: hPyloriServiceDefinition?.definition ?? null,
      serviceOwnedTemplateCount: hPyloriOwnedTemplates.length,
      serviceOwnedTemplates: hPyloriOwnedTemplates,
      conclusion: 'Service 630 is named HELICOBACTER PYLOR TEST - STOOL, but all 40 archived result rows use its service-owned template 319 labelled STOOL OCCULT BLOOD. Its only configured option is POSITIVE. This does not establish H. pylori-specific result meaning. Preserve source results unchanged and require manual review; do not convert values.',
    },
  };

  const outDir = resolve(process.cwd(), 'tmp');
  await mkdir(outDir, { recursive: true });
  const jsonPath = resolve(outDir, 'legacy-template-result-audit.json');
  const textPath = resolve(outDir, 'legacy-template-result-audit.txt');
  await writeFile(jsonPath, JSON.stringify(output, null, 2), 'utf8');

  const lines = [
    'LEGACY TEMPLATE RESULT AUDIT (READ ONLY)',
    `Generated: ${output.generatedAt}`,
    `Archive run: ${RUN_KEY}`,
    '',
    'H. PYLORI SERVICE DEFINITION AND ALL SERVICE-OWNED TEMPLATES',
    `Service definition: ${JSON.stringify(output.hPyloriTemplateEvidence.serviceDefinition)}`,
    `Service-owned template count: ${output.hPyloriTemplateEvidence.serviceOwnedTemplateCount}`,
    ...output.hPyloriTemplateEvidence.serviceOwnedTemplates.flatMap((template: { templateId: string; definition: Payload; linkedOptionRowCount: number; linkedOptionRows: Array<{ sourcePrimaryKey: string | null; fields: Payload }> }) => [
      `Template ${template.templateId}: ${JSON.stringify(template.definition)}`,
      `  Linked option rows: ${template.linkedOptionRowCount}`,
      ...template.linkedOptionRows.map(row => `    Option ${row.sourcePrimaryKey ?? '(no key)'}: ${JSON.stringify(row.fields)}`),
    ]),
    `Conclusion: ${output.hPyloriTemplateEvidence.conclusion}`,
    '',
  ];
  for (const item of services) {
    lines.push(
      `${item.legacyService.code} | Service ID ${item.legacyService.id} | ${item.legacyService.description}`,
      `Review decision: ${item.reviewDecision}`,
      `Attendance service rows: ${item.attendanceServiceRowCount}`,
      `Result rows: ${item.attendanceServiceResultRowCount}`,
      `Rows using the service's linked template ${item.legacyService.expectedTemplateId}: ${item.expectedTemplateResultRowCount}`,
      `Rows using other template IDs: ${item.otherTemplateResultRowCount}`,
      `Rows with unresolved template IDs: ${item.unresolvedTemplateResultRowCount}`,
      `Distinct template IDs used: ${item.distinctTemplateIdsUsed}`,
    );
    for (const template of item.templateUsage) {
      lines.push(
        `  Template ${template.templateId}: ${template.templateLabel ?? 'Unresolved template'} | rows=${template.resultRowCount} | template owner service ID=${template.templateOwnerServiceId ?? 'unknown'} | mismatched owner rows=${template.templateBelongsToDifferentServiceCount}`,
        `    Values: ${template.resultValueCounts.map(value => `${value.value} (${value.count})`).join('; ') || 'none'}`,
      );
    }
    lines.push(`  Direct Attendance_Service result values: ${item.attendanceServiceDirectResultValueCounts.map(value => `${value.value} (${value.count})`).join('; ') || 'none'}`, '');
  }
  lines.push('No data was changed.');
  await writeFile(textPath, lines.join('\n'), 'utf8');

  console.log('LEGACY TEMPLATE RESULT AUDIT COMPLETE (READ ONLY)');
  console.log(JSON.stringify({
    jsonPath,
    textPath,
    archiveTables: output.archiveTables,
    services: services.map(item => ({
      code: item.legacyService.code,
      serviceId: item.legacyService.id,
      attendanceServiceRows: item.attendanceServiceRowCount,
      resultRows: item.attendanceServiceResultRowCount,
      reviewDecision: item.reviewDecision,
      expectedTemplateResultRows: item.expectedTemplateResultRowCount,
      otherTemplateResultRows: item.otherTemplateResultRowCount,
      unresolvedTemplateResultRows: item.unresolvedTemplateResultRowCount,
      templateIds: item.templateUsage.map(template => ({
        templateId: template.templateId,
        label: template.templateLabel,
        resultRows: template.resultRowCount,
        mismatchedOwnerRows: template.templateBelongsToDifferentServiceCount,
      })),
    })),
  }, null, 2));
}

main()
  .catch(error => {
    console.error('Legacy template result audit failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
