import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';

/**
 * Applies owner-confirmed lab service mappings (legacyOwnerLabMappings.json) so the charge lines for these
 * services show in Veridian. Result values are never converted here: later phases fill only matching fields.
 * Dry run by default; pass --apply to save. Each legacy service description must contain the expected word.
 */
const prisma = new PrismaClient();
type Decision = { sourceServiceId: number; expectDescription: string; targetCode: string; note: string };

async function main() {
  const apply = process.argv.includes('--apply');
  const decisions = JSON.parse(await readFile(resolve(process.cwd(), 'src/scripts/legacyOwnerLabMappings.json'), 'utf8')) as Decision[];
  const rows = await prisma.legacyServiceMapping.findMany({ where: { sourceSystem: 'sqlserver', sourceDatabase: 'HospitalBooks', sourceServiceId: { in: decisions.map(d => d.sourceServiceId) } } });
  const targets = await prisma.serviceCatalog.findMany({ where: { code: { in: decisions.map(d => d.targetCode) } }, select: { id: true, code: true, name: true, serviceType: true, isActive: true } });
  const rowById = new Map(rows.map(r => [r.sourceServiceId, r]));
  const targetByCode = new Map(targets.map(t => [t.code, t]));
  const ready: Array<{ d: Decision; rowId: string; targetId: string }> = [];
  for (const d of decisions) {
    const row = rowById.get(d.sourceServiceId); const t = targetByCode.get(d.targetCode);
    const label = `${d.sourceServiceId} ${row?.sourceDescription ?? '?'} -> ${d.targetCode} ${t?.name ?? ''}`;
    if (!row) { console.log(`SKIPPED (no legacy mapping row): ${label}`); continue; }
    if (!(row.sourceDescription ?? '').toUpperCase().includes(d.expectDescription)) { console.log(`SKIPPED (description does not contain ${d.expectDescription}): ${label}`); continue; }
    if (!t || t.serviceType !== 'lab_test') { console.log(`SKIPPED (target missing or not a lab test; run seed:core): ${label}`); continue; }
    console.log(`${row.mappingStatus === 'mapped' && row.targetServiceCatalogId === t.id ? 'ALREADY ' : 'READY   '} ${label}${t.isActive ? '' : ' (target inactive)'}`);
    ready.push({ d, rowId: row.id, targetId: t.id });
  }
  if (!apply) { console.log(`Dry run: ${ready.length} ready. Nothing saved. Re-run with --apply.`); return; }
  await prisma.$transaction(ready.map(({ d, rowId, targetId }) => prisma.legacyServiceMapping.update({
    where: { id: rowId }, data: { targetServiceCatalogId: targetId, mappingStatus: 'mapped', mappingNotes: d.note, reviewedBy: 'owner', reviewedAt: new Date() },
  })));
  console.log(`Saved ${ready.length} mapping(s). No catalog or clinical records changed.`);
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
