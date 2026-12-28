import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';
const SOURCE_SCHEMA = 'dbo';
// Default to the latest completed recopy; pass --run-key=<key> to audit another snapshot.
const RUN_KEY = process.argv.find(arg => arg.startsWith('--run-key='))?.slice('--run-key='.length)
  ?? 'hospitalbooks-recopy-2026-12-17';

const TARGET_SERVICES = [
  { id: 605, code: 'CDC', description: 'RETROSCREEN', expectedTemplateId: null },
  { id: 630, code: 'HINVES25', description: 'HELICOBACTER PYLOR TEST - STOOL', expectedTemplateId: '319' },
  { id: 1539, code: 'HSCAN007', description: 'FULL BLOOD COUNT (FBC)', expectedTemplateId: '933' },
  { id: 1535, code: 'HSCAN003', description: 'BF FOR MPS', expectedTemplateId: '937' },
  { id: 698, code: 'INVE09D', description: 'B/F FOR MALARIA PARASITES', expectedTemplateId: null },
  { id: 730, code: 'INVE52D', description: 'FULL BLOOD COUNT FBC (AUTOMATION)', expectedTemplateId: null },
  { id: 728, code: 'INVE38E', description: 'WIDAL TEST', expectedTemplateId: null },
  { id: 740, code: 'INVE99D', description: 'ROUTINE URINE EXAMINATION', expectedTemplateId: null },
  { id: 1430, code: 'INVE62D', description: 'HELICOBACTER PYLORI TEST', expectedTemplateId: null },
  { id: 614, code: 'HINVES09', description: 'HEPATITIS B SCREENING', expectedTemplateId: null },
  { id: 608, code: 'HINVES03', description: 'MCH (historically used for haemoglobin result entry; verify actual recorded values)', expectedTemplateId: null },
  { id: 640, code: 'HINVES35', description: 'BLOOD FILM COMMENT', expectedTemplateId: null },
  { id: 650, code: 'HINVES45', description: 'CARDIAC PROFILE', expectedTemplateId: null },
  { id: 644, code: 'HINVES39', description: 'ELECTROLYTES', expectedTemplateId: null },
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

  const optionsByTemplate = new Map<string, Array<{ sourcePrimaryKey: string | null; fields: Payload }>>();
  for (const row of optionRows) {
    const payload = object(row.payload);
    const linkedTemplateIds = Object.entries(payload)
      .filter(([key, value]) => /template.*id|result.*id|component.*id/i.test(key) && value !== null && value !== undefined)
      .map(([, value]) => String(value));
    for (const templateId of new Set(linkedTemplateIds)) {
      const list = optionsByTemplate.get(templateId) ?? [];
      list.push({ sourcePrimaryKey: row.sourcePrimaryKey, fields: payload });
      optionsByTemplate.set(templateId, list);
    }
  }

  const ownedTemplatesByService = new Map<number, Array<{
    templateId: string;
    definition: Payload;
    linkedOptionRowCount: number;
    linkedOptionRows: Array<{ sourcePrimaryKey: string | null; fields: Payload }>;
  }>>();
  for (const [templateId, template] of templateById.entries()) {
    if (template.serviceId === null || !wantedIds.has(template.serviceId)) continue;
    const linkedOptions = optionsByTemplate.get(templateId) ?? [];
    const list = ownedTemplatesByService.get(template.serviceId) ?? [];
    list.push({
      templateId,
      definition: template.definition,
      linkedOptionRowCount: linkedOptions.length,
      linkedOptionRows: linkedOptions,
    });
    ownedTemplatesByService.set(template.serviceId, list);
  }
  for (const list of ownedTemplatesByService.values()) list.sort((a, b) => a.templateId.localeCompare(b.templateId));
  const hPyloriOwnedTemplates = ownedTemplatesByService.get(630) ?? [];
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
        linkedOptionRowCount: (optionsByTemplate.get(templateId) ?? []).length,
        linkedOptions: (optionsByTemplate.get(templateId) ?? []).map(option => option.fields),
        resultRowCount: items.length,
        distinctResultValueCount: new Set(items.map(item => item.result).filter((value): value is string => Boolean(value))).size,
        resultValueCounts: summarizeValues(items.map(item => item.result)),
        commentsPresentCount: items.filter(item => item.hasComments).length,
        templateBelongsToDifferentServiceCount: foreignOwnerCount,
      };
    }).sort((a, b) => b.resultRowCount - a.resultRowCount || a.templateId.localeCompare(b.templateId));

    const serviceDefinition = serviceDefinitions.get(service.id);
    const direct = directResults.get(service.id) ?? [];
    const expectedTemplateResultRowCount = service.expectedTemplateId
      ? rows.filter(row => row.templateId === service.expectedTemplateId).length
      : null;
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
      otherTemplateResultRowCount: service.expectedTemplateId === null
        ? null
        : rows.length - expectedTemplateResultRowCount!,
      unresolvedTemplateResultRowCount,
      distinctTemplateIdsUsed: grouped.size,
      templateUsage,
      reviewDecision: rows.length === 0
        ? 'no_historical_result_rows_found_retain_service_and_history'
        : service.id === 605 || service.id === 630 || service.id === 608 || service.id === 640
          ? 'manual_review_mapping_preserve_historical_results'
          : 'review_historical_result_evidence_before_mapping_changes',
      review: rows.length === 0
        ? 'No linked attendance_service_results rows were found in the completed archive. Retain the service and attendance history; absence of result rows is not approval to delete or remap the service.'
        : service.id === 605
          ? 'Review the exact service-owned template definition, result options, and historical values to identify which retroviral/retro-screening marker was recorded. Do not assume HIV, hepatitis, or another marker from the RETROSCREEN label alone; preserve all historical values unchanged until the marker and specimen are confirmed.'
          : service.id === 630
          ? 'The service is explicitly named Helicobacter pylori stool, but its recorded results use a service-owned template labelled STOOL OCCULT BLOOD with only a generic POSITIVE option. Preserve historical result rows unchanged; do not convert them into H. pylori results.'
          : service.id === 608
            ? 'The administrator reports that this legacy MCH service was mainly used to enter haemoglobin results. Inspect the actual historical result-value distribution and template ownership against the Haemoglobin Estimation catalogue entry (INVE60D). Treat this operational explanation as review evidence, not proof that every historical value is haemoglobin; preserve original labels and values.'
            : service.id === 640
              ? 'Inspect actual recorded comments and template ownership to determine whether this was a standalone blood-film interpretation or a comment captured as part of an FBC workflow. Do not map it to a complete FBC service solely because the target name includes film comment.'
              : 'Compare actual template definitions, options, ownership, and recorded values with the service description and target template. This is evidence for clinical review, not approval to change a mapping.',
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
    serviceOwnedTemplateEvidence: Object.fromEntries(TARGET_SERVICES.map(service => [
      String(service.id),
      {
        legacyServiceId: service.id,
        serviceDefinition: serviceDefinitions.get(service.id)?.definition ?? null,
        serviceOwnedTemplateCount: (ownedTemplatesByService.get(service.id) ?? []).length,
        serviceOwnedTemplates: ownedTemplatesByService.get(service.id) ?? [],
      },
    ])),
    hPyloriTemplateEvidence: {
      legacyServiceId: 630,
      serviceDefinition: hPyloriServiceDefinition?.definition ?? null,
      serviceOwnedTemplateCount: hPyloriOwnedTemplates.length,
      serviceOwnedTemplates: hPyloriOwnedTemplates,
      conclusion: 'Service 630 is named HELICOBACTER PYLOR TEST - STOOL, but its recorded results use a service-owned template labelled STOOL OCCULT BLOOD with only a generic POSITIVE option. This does not establish H. pylori-specific result meaning. Preserve source results unchanged and require manual review; do not convert values.',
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
    'SERVICE-OWNED TEMPLATE DEFINITIONS AND LINKED OPTIONS',
    ...TARGET_SERVICES.flatMap(service => {
      const evidence = (output.serviceOwnedTemplateEvidence as Record<string, {
        serviceDefinition: Payload | null;
        serviceOwnedTemplateCount: number;
        serviceOwnedTemplates: Array<{ templateId: string; definition: Payload; linkedOptionRowCount: number; linkedOptionRows: Array<{ sourcePrimaryKey: string | null; fields: Payload }> }>;
      }>)[String(service.id)];
      return [
        `Service ${service.id} (${service.code}) definition: ${JSON.stringify(evidence.serviceDefinition)}`,
        `  Owned templates: ${evidence.serviceOwnedTemplateCount}`,
        ...evidence.serviceOwnedTemplates.flatMap(template => [
          `  Template ${template.templateId}: ${JSON.stringify(template.definition)}`,
          `    Linked option rows: ${template.linkedOptionRowCount}`,
          ...template.linkedOptionRows.map(row => `      Option ${row.sourcePrimaryKey ?? '(no key)'}: ${JSON.stringify(row.fields)}`),
        ]),
      ];
    }),
    '',
  ];
  for (const item of services) {
    lines.push(
      `${item.legacyService.code} | Service ID ${item.legacyService.id} | ${item.legacyService.description}`,
      `Review decision: ${item.reviewDecision}`,
      `Attendance service rows: ${item.attendanceServiceRowCount}`,
      `Result rows: ${item.attendanceServiceResultRowCount}`,
      `Rows using the service's linked template ${item.legacyService.expectedTemplateId ?? '(not pre-assigned)'}: ${item.expectedTemplateResultRowCount ?? 'not assessed'}`,
      `Rows using other template IDs: ${item.otherTemplateResultRowCount ?? 'not assessed'}`,
      `Rows with unresolved template IDs: ${item.unresolvedTemplateResultRowCount}`,
      `Distinct template IDs used: ${item.distinctTemplateIdsUsed}`,
    );
    for (const template of item.templateUsage) {
      lines.push(
        `  Template ${template.templateId}: ${template.templateLabel ?? 'Unresolved template'} | rows=${template.resultRowCount} | template owner service ID=${template.templateOwnerServiceId ?? 'unknown'} | mismatched owner rows=${template.templateBelongsToDifferentServiceCount}`,
        `    Options configured: ${template.linkedOptionRowCount}`,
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
        ownerServiceId: template.templateOwnerServiceId,
        resultRows: template.resultRowCount,
        options: template.linkedOptionRowCount,
        mismatchedOwnerRows: template.templateBelongsToDifferentServiceCount,
      })),
      ownedTemplateIds: (ownedTemplatesByService.get(item.legacyService.id) ?? []).map(template => ({
        templateId: template.templateId,
        label: asText(first(template.definition, ['description', 'Description', 'name', 'Name'])),
        options: template.linkedOptionRowCount,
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
