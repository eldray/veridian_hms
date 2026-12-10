import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';
type Payload = Record<string, unknown>;

function object(value: Prisma.JsonValue): Payload {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Payload : {};
}
function value(payload: Payload, keys: string[]): unknown {
  for (const key of keys) {
    const found = payload[key];
    if (found !== null && found !== undefined && String(found).trim() !== '') return found;
  }
  return null;
}
function text(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value).trim() || null;
}
function integer(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = Number.parseInt(String(value), 10);
  return Number.isFinite(n) ? n : null;
}
function flag(value: unknown): boolean {
  return ['1', 'true', 'yes', 'y'].includes(String(value ?? '').trim().toLowerCase());
}
const STOP = new Set(['and','the','for','of','with','test','service','routine','examination','exam','scan','ultrasound','top','up','daily','per','day','fee','adult','child','general']);
function tokens(input: string): Set<string> {
  return new Set(input.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(/\s+/).filter(t => t.length > 1 && !STOP.has(t)));
}
function score(source: string, target: string): number {
  const a = tokens(source), b = tokens(target);
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const token of a) if (b.has(token)) common++;
  const jaccard = common / (a.size + b.size - common);
  const containment = common / Math.min(a.size, b.size);
  return Math.round((jaccard * 0.65 + containment * 0.35) * 100);
}

async function main() {
  const [serviceRows, attendanceRows, mappings, catalogue] = await Promise.all([
    prisma.legacyImportRecord.findMany({
      where: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, sourceTable: 'Service_List' },
      select: { sourcePrimaryKey: true, payload: true },
    }),
    prisma.legacyImportRecord.findMany({
      where: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, sourceTable: 'Attendance_Service' },
      select: { payload: true },
    }),
    prisma.legacyServiceMapping.findMany({
      where: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE },
      select: { sourceServiceId: true, mappingStatus: true, targetServiceCatalogId: true, mappingNotes: true },
    }),
    prisma.serviceCatalog.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true, serviceCategory: true, serviceType: true },
    }),
  ]);
  const usage = new Map<number, number>();
  for (const row of attendanceRows) {
    const id = integer(value(object(row.payload), ['Service_ID','ServiceId','service_id']));
    if (id !== null) usage.set(id, (usage.get(id) ?? 0) + 1);
  }
  const mappingById = new Map(mappings.map(m => [m.sourceServiceId, m]));
  const unresolved = serviceRows.flatMap(row => {
    const p = object(row.payload);
    const id = integer(value(p, ['Service_ID','ServiceId','service_id'])) ?? integer(row.sourcePrimaryKey);
    if (id === null || !(usage.get(id) ?? 0)) return [];
    const m = mappingById.get(id);
    if (m && ['mapped','retired'].includes(m.mappingStatus)) return [];
    const description = text(value(p, ['Service_Description','Service_Name','Description','Name','service_description'])) ?? 'Unknown description';
    const code = text(value(p, ['Service_Code','ServiceCode','Code','service_code']));
    const searchText = [description, code].filter(Boolean).join(' ');
    const candidates = catalogue.map(c => ({
      id: c.id, code: c.code, name: c.name, serviceCategory: c.serviceCategory, serviceType: c.serviceType,
      score: score(searchText, [c.name, c.code ?? '', c.serviceCategory ?? '', c.serviceType ?? ''].join(' ')),
    })).filter(c => c.score >= 18).sort((a,b) => b.score-a.score).slice(0,5);
    return [{
      legacyServiceId: id, legacyCode: code, description,
      transactionCount: usage.get(id) ?? 0,
      isTopUp: flag(value(p, ['IsTopUp','is_top_up','Is_Top_Up'])),
      categoryId: text(value(p, ['Category_ID','CategoryId'])),
      financialCategoryId: text(value(p, ['FinancialCategoryID','Financial_Category_ID','FinancialCategoryId'])),
      mappingStatus: m?.mappingStatus ?? 'unmapped',
      existingNotes: m?.mappingNotes ?? null,
      candidates,
    }];
  }).sort((a,b) => b.transactionCount-a.transactionCount || a.legacyServiceId-b.legacyServiceId);

  const report = {
    generatedAt: new Date().toISOString(),
    source: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE },
    note: 'Candidate ranking is a text similarity aid only. It does not approve or apply mappings. Verify specimen, procedure, age group, billing class and top-up status before mapping.',
    unresolvedServiceCount: unresolved.length,
    activeCatalogueCount: catalogue.length,
    services: unresolved,
  };
  const outputPath = resolve(process.cwd(), process.argv[2] ?? 'tmp/legacy-service-candidates.json');
  await mkdir(resolve(outputPath, '..'), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log('LEGACY SERVICE CANDIDATE REPORT COMPLETE (READ ONLY)');
  console.log(JSON.stringify({
    outputPath,
    unresolvedServiceCount: unresolved.length,
    activeCatalogueCount: catalogue.length,
    servicesWithCandidates: unresolved.filter(s => s.candidates.length).length,
    servicesWithoutCandidates: unresolved.filter(s => !s.candidates.length).length,
    top20: unresolved.slice(0,20).map(s => ({
      id: s.legacyServiceId, code: s.legacyCode, description: s.description,
      transactions: s.transactionCount, topUp: s.isTopUp,
      candidates: s.candidates.slice(0,3).map(c => ({ code:c.code, name:c.name, score:c.score })),
    })),
  }, null, 2));
  console.log('No mappings, catalogue entries or operational HMS records were changed.');
}
main().catch(error => { console.error('Candidate report failed:', error); process.exitCode = 1; })
  .finally(async () => { await prisma.$disconnect(); });
