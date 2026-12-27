import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { ArchiveReader } from '../migration/hospitalbooks/archiveLoader';
import { field, text } from '../migration/hospitalbooks/legacyRow';

/**
 * READ-ONLY. For every legacy service that is not yet mapped (review or no mapping row), suggests the closest
 * Veridian service catalog entries by code and name. Nothing is changed; you confirm the matches and they are
 * applied through the same reviewed mapping files used before.
 *
 *   npm run legacy:service-suggestions -- --run-key=<archive run key> [--min-lines=1]
 */
const prisma = new PrismaClient();
const argValue = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;

const STOP = new Set(['test', 'the', 'and', 'of', 'for', 'a', 'in', 'to', 'with', 'per']);
const tokens = (s: string | null | undefined) => new Set((s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(t => t && !STOP.has(t)));
function similarity(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / (a.size + b.size - shared);
}
const normCode = (c: string | null | undefined) => (c ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

async function main() {
  const runKey = argValue('run-key');
  const database = process.env.LEGACY_SQLSERVER_DATABASE;
  if (!runKey || !database) throw new Error('Use --run-key=<archive run key> and set LEGACY_SQLSERVER_DATABASE');
  const minLines = Number(argValue('min-lines') ?? 1);
  const reader = new ArchiveReader(prisma, database, runKey);
  const [lines, services] = await Promise.all([reader.load('Attendance_Service'), reader.load('Service_List')]);
  const mappings = await prisma.legacyServiceMapping.findMany({ where: { sourceSystem: 'sqlserver', sourceDatabase: database }, select: { sourceServiceId: true, mappingStatus: true, targetServiceCatalogId: true, mappingNotes: true } });
  const mappingById = new Map(mappings.map(m => [String(m.sourceServiceId), m]));
  const catalog = await prisma.serviceCatalog.findMany({ where: { isActive: true }, select: { id: true, code: true, name: true, serviceType: true, nhisServiceCode: true } });
  const catalogTokens = catalog.map(c => ({ c, t: tokens(c.name), code: normCode(c.code) }));

  const perService = new Map<string, { lines: number; amount: number }>();
  for (const l of lines) {
    const id = text(field(l, 'Service_ID')); if (!id) continue;
    const m = mappingById.get(id);
    if (m?.mappingStatus === 'mapped' && m.targetServiceCatalogId) continue;
    const p = perService.get(id) ?? { lines: 0, amount: 0 }; p.lines++; p.amount += Number(field(l, 'Amt') ?? 0) || 0; perService.set(id, p);
  }
  const info = new Map(services.map(s => [text(field(s, 'Service_ID')) ?? '', { code: text(field(s, 'Code')), description: text(field(s, 'Description')) }]));

  const out = [...perService.entries()].filter(([, v]) => v.lines >= minLines).sort((a, b) => b[1].lines - a[1].lines).map(([id, v]) => {
    const i = info.get(id);
    const t = tokens(i?.description);
    const candidates = catalogTokens
      .map(({ c, t: ct, code }) => ({ c, score: Math.max(similarity(t, ct), code && code === normCode(i?.code) ? 1 : 0) }))
      .filter(x => x.score >= 0.4).sort((a, b) => b.score - a.score).slice(0, 3)
      .map(x => ({ code: x.c.code, name: x.c.name, type: String(x.c.serviceType), score: Math.round(x.score * 100) / 100 }));
    return { serviceId: id, code: i?.code ?? null, description: i?.description ?? null, status: mappingById.get(id)?.mappingStatus ?? 'no_mapping_row', reviewNote: mappingById.get(id)?.mappingNotes ?? null, lines: v.lines, amount: Math.round(v.amount * 100) / 100, candidates };
  });

  const dir = path.resolve(process.cwd(), 'tmp');
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `legacy-service-suggestions-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  await writeFile(file, JSON.stringify(out, null, 2), 'utf8');
  console.log(`${out.length} unmapped services; ${out.filter(o => o.candidates.length).length} have at least one suggested match.`);
  for (const o of out.slice(0, 25)) console.log(`${String(o.lines).padStart(6)} lines  ${o.code ?? '?'}  ${o.description}  [${o.status}]  ->  ${o.candidates.map(c => `${c.code} "${c.name}" (${c.score})`).join(' | ') || 'no match'}`);
  console.log(`Report: ${path.relative(process.cwd(), file)}`);
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
