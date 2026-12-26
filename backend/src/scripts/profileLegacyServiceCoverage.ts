import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { ArchiveReader } from '../migration/hospitalbooks/archiveLoader';
import { field, num, text } from '../migration/hospitalbooks/legacyRow';

/**
 * READ-ONLY coverage report for the services and lab-results phases.
 * Reads the archived HospitalBooks tables and Veridian's legacy_service_mappings. Counts and amounts only:
 * no patient names or identifiers.
 *
 *   npm run legacy:service-coverage -- --run-key=<archive run key>
 */
const prisma = new PrismaClient();
const argValue = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;

async function main() {
  const runKey = argValue('run-key');
  const database = process.env.LEGACY_SQLSERVER_DATABASE;
  if (!runKey) throw new Error('Use --run-key=<archive run key>');
  if (!database) throw new Error('Missing LEGACY_SQLSERVER_DATABASE');
  const reader = new ArchiveReader(prisma, database, runKey);
  const [lines, services, categories, results, templates] = await Promise.all([
    reader.load('Attendance_Service'), reader.load('Service_List'), reader.load('Service_Category', { optional: true }),
    reader.load('attendance_service_results'), reader.load('service_result_templates', { optional: true }),
  ]);
  const mappings = await prisma.legacyServiceMapping.findMany({ where: { sourceSystem: 'sqlserver', sourceDatabase: database }, select: { sourceServiceId: true, mappingStatus: true, targetServiceCatalogId: true } });
  const mappingById = new Map(mappings.map(m => [String(m.sourceServiceId), m]));
  const catalog = await prisma.serviceCatalog.findMany({ select: { id: true, serviceType: true, labTestTemplateId: true, procedureTemplateId: true, stockItemId: true } });
  const catalogById = new Map(catalog.map(c => [c.id, c]));
  const categoryName = new Map(categories.map(c => [text(field(c, 'Category_ID')) ?? '', text(field(c, 'Description')) ?? '']));
  const serviceInfo = new Map(services.map(s => [text(field(s, 'Service_ID')) ?? '', { code: text(field(s, 'Code')), description: text(field(s, 'Description')), category: categoryName.get(text(field(s, 'Category_ID')) ?? '') ?? null, topUp: field(s, 'IsTopUp') === true || field(s, 'IsTopUp') === 1 }]));

  const statusOf = (serviceId: string) => {
    const m = mappingById.get(serviceId);
    if (!m) return 'no_mapping_row';
    if (m.mappingStatus === 'mapped' && !m.targetServiceCatalogId) return 'mapped_without_target';
    return m.mappingStatus;
  };

  const byStatus: Record<string, { lines: number; amount: number }> = {};
  const byTargetType: Record<string, { lines: number; amount: number }> = {};
  const perService = new Map<string, { lines: number; amount: number }>();
  const lineService = new Map<string, string>();
  for (const l of lines) {
    const serviceId = text(field(l, 'Service_ID')) ?? '(none)';
    const amount = num(field(l, 'Amt')) ?? 0;
    const status = statusOf(serviceId);
    (byStatus[status] ??= { lines: 0, amount: 0 }).lines++; byStatus[status].amount += amount;
    const per = perService.get(serviceId) ?? { lines: 0, amount: 0 }; per.lines++; per.amount += amount; perService.set(serviceId, per);
    const lineId = text(field(l, 'Attendance_Service_ID')); if (lineId) lineService.set(lineId, serviceId);
    const target = mappingById.get(serviceId)?.targetServiceCatalogId ? catalogById.get(mappingById.get(serviceId)!.targetServiceCatalogId!) : undefined;
    if (target) { const k = String(target.serviceType); (byTargetType[k] ??= { lines: 0, amount: 0 }).lines++; byTargetType[k].amount += amount; }
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  const topUnmapped = [...perService.entries()].filter(([id]) => statusOf(id) !== 'mapped').sort((a, b) => b[1].lines - a[1].lines).slice(0, 40)
    .map(([id, v]) => ({ serviceId: id, code: serviceInfo.get(id)?.code ?? null, description: serviceInfo.get(id)?.description ?? null, category: serviceInfo.get(id)?.category ?? null, status: statusOf(id), lines: v.lines, amount: round(v.amount) }));

  // Results: can each result row be tied to a mapped service whose target has a lab template?
  const resultBuckets: Record<string, number> = {};
  let emptyResults = 0;
  for (const r of results) {
    const serviceId = lineService.get(text(field(r, 'attendance_service_id')) ?? '');
    if (!serviceId) { resultBuckets.no_service_line = (resultBuckets.no_service_line || 0) + 1; continue; }
    if (!text(field(r, 'result'))) emptyResults++;
    const m = mappingById.get(serviceId);
    const target = m?.targetServiceCatalogId ? catalogById.get(m.targetServiceCatalogId) : undefined;
    const key = !m ? 'service_has_no_mapping_row' : !target ? `service_${statusOf(serviceId)}` : target.labTestTemplateId ? 'mapped_to_lab_template' : `mapped_but_no_lab_template (${String(target.serviceType)})`;
    resultBuckets[key] = (resultBuckets[key] || 0) + 1;
  }
  const templatesPerService = new Map<string, number>();
  for (const t of templates) { const s = text(field(t, 'service_id')); if (s) templatesPerService.set(s, (templatesPerService.get(s) || 0) + 1); }

  const report = {
    runKey, generatedAt: new Date().toISOString(),
    serviceLines: { total: lines.length, byMappingStatus: Object.fromEntries(Object.entries(byStatus).map(([k, v]) => [k, { lines: v.lines, amount: round(v.amount) }])), mappedLinesByVeridianServiceType: Object.fromEntries(Object.entries(byTargetType).map(([k, v]) => [k, { lines: v.lines, amount: round(v.amount) }])) },
    topServicesNeedingMapping: topUnmapped,
    results: { totalRows: results.length, emptyResultValues: emptyResults, byCoverage: resultBuckets, legacyServicesWithResultTemplates: templatesPerService.size },
    veridian: { serviceCatalogEntries: catalog.length, withLabTemplate: catalog.filter(c => c.labTestTemplateId).length, withProcedureTemplate: catalog.filter(c => c.procedureTemplateId).length, withStockItem: catalog.filter(c => c.stockItemId).length },
  };
  const dir = path.resolve(process.cwd(), 'tmp');
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `legacy-service-coverage-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  await writeFile(file, JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify({ serviceLines: report.serviceLines, results: report.results, veridian: report.veridian }, null, 2));
  console.log(`Top services needing mapping: ${topUnmapped.length} (see the report file)`);
  console.log(`Report: ${path.relative(process.cwd(), file)}`);
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
