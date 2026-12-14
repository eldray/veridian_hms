import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';

/**
 * Maps legacy "TOP-UP" billing lines to the same Veridian test/procedure/scan as the
 * service they top up. Decisions come from legacyTopUpMappings.json (owner-reviewed).
 * Dry run by default; pass --apply to save. Never creates or changes ServiceCatalog rows.
 * A line already mapped to a different target is reported and skipped unless the decision
 * carries replaceExisting=true.
 */
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';
const prisma = new PrismaClient();

type Decision = {
  sourceServiceId: number; sourceCode: string; sourceDescription: string;
  targetCode: string; mappingNotes: string; replaceExisting?: boolean;
};

const codeVariants = (code: string) => [code, `PROC-${code}`, `SCAN-${code}`, `SCAN-${code.toLowerCase()}`, code.toLowerCase()];

async function main() {
  const decisions = JSON.parse(await readFile(resolve(process.cwd(), 'src/scripts/legacyTopUpMappings.json'), 'utf8')) as Decision[];
  const apply = process.argv.includes('--apply');
  const targets = await prisma.serviceCatalog.findMany({
    where: { code: { in: [...new Set(decisions.flatMap(d => codeVariants(d.targetCode)))] }, isActive: true },
    select: { id: true, code: true, name: true },
  });
  const byCode = new Map(targets.map(t => [t.code, t]));
  const existing = await prisma.legacyServiceMapping.findMany({
    where: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, sourceServiceId: { in: decisions.map(d => d.sourceServiceId) } },
    select: { sourceServiceId: true, mappingStatus: true, targetServiceCatalogId: true },
  });
  const existingById = new Map(existing.map(e => [e.sourceServiceId, e]));

  const ready: Array<{ d: Decision; targetId: string }> = [];
  const missing: string[] = []; const conflicts: string[] = []; let already = 0;
  for (const d of decisions) {
    const target = codeVariants(d.targetCode).map(c => byCode.get(c)).find(Boolean);
    if (!target) { missing.push(`${d.sourceServiceId} ${d.sourceCode} -> ${d.targetCode}`); continue; }
    const ex = existingById.get(d.sourceServiceId);
    if (ex?.mappingStatus === 'mapped' && ex.targetServiceCatalogId === target.id) { already++; continue; }
    if (ex?.mappingStatus === 'mapped' && ex.targetServiceCatalogId !== target.id && !d.replaceExisting) {
      conflicts.push(`${d.sourceServiceId} ${d.sourceCode} already mapped elsewhere; proposed ${target.code}`); continue;
    }
    ready.push({ d, targetId: target.id });
  }
  console.log(`${decisions.length} decisions: ${ready.length} to save, ${already} already mapped, ${conflicts.length} conflicts, ${missing.length} target not found.`);
  conflicts.forEach(c => console.log(`CONFLICT (skipped): ${c}`));
  missing.forEach(m => console.log(`TARGET NOT FOUND (skipped): ${m}`));
  if (!apply) { console.log('Dry run: no database changes. Re-run with --apply to save.'); return; }

  await prisma.$transaction(ready.map(({ d, targetId }) => prisma.legacyServiceMapping.upsert({
    where: { sourceSystem_sourceDatabase_sourceServiceId: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, sourceServiceId: d.sourceServiceId } },
    create: { sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, sourceServiceId: d.sourceServiceId, sourceCode: d.sourceCode,
      sourceDescription: d.sourceDescription, targetServiceCatalogId: targetId, mappingStatus: 'mapped', mappingNotes: d.mappingNotes,
      reviewedBy: 'legacy-service-preservation', reviewedAt: new Date() },
    update: { targetServiceCatalogId: targetId, mappingStatus: 'mapped', mappingNotes: d.mappingNotes,
      reviewedBy: 'legacy-service-preservation', reviewedAt: new Date() },
  })));
  console.log(`Saved ${ready.length} top-up mapping(s). No ServiceCatalog or operational records changed.`);
}

main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
