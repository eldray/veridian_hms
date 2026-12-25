import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { assertApplyAllowed } from '../migration/hospitalbooks/targetGuard';

/**
 * Undo a cutover import phase, using legacy_entity_map to find exactly what that phase created.
 * Meant for rehearsals: import, check, roll back, fix, import again.
 *
 *   npm run legacy:cutover-rollback -- --phase=attendances                      (dry run: counts only)
 *   npm run legacy:cutover-rollback -- --phase=attendances --apply --confirm-target=<database name>
 *
 * Phases must be rolled back in reverse order (attendances before patients). Records that staff created
 * in Veridian by hand are never touched: only rows listed in legacy_entity_map are removed, and a patient is
 * kept (and reported) if it has any visit that was not imported.
 */

const prisma = new PrismaClient();
const argValue = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const BATCH = 500;

// Import order. Rollback walks it backwards.
const PHASE_ORDER: Array<{ phase: string; sourceTable: string }> = [
  { phase: 'patients', sourceTable: 'Patients' },
  { phase: 'attendances', sourceTable: 'Attendance' },
];

async function main() {
  const phase = argValue('phase');
  const apply = process.argv.includes('--apply');
  const index = PHASE_ORDER.findIndex(p => p.phase === phase);
  if (index < 0) throw new Error(`Use --phase=<${PHASE_ORDER.map(p => p.phase).join('|')}>`);
  const target = assertApplyAllowed({ apply, confirmTarget: argValue('confirm-target') });
  const { sourceTable } = PHASE_ORDER[index];
  console.log(`Rollback: phase ${phase}, target database "${target}", ${apply ? 'APPLY' : 'dry run'}`);

  for (const later of PHASE_ORDER.slice(index + 1)) {
    const remaining = await prisma.legacyEntityMap.count({ where: { sourceSystem: 'hospitalbooks', sourceTable: later.sourceTable } });
    if (remaining > 0) throw new Error(`Roll back phase "${later.phase}" first (${remaining} of its records are still imported).`);
  }

  const maps = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable }, select: { id: true, targetId: true } });
  console.log(`${maps.length} imported ${phase} found.`);
  if (!maps.length) return;

  let removed = 0;
  let kept = 0;
  for (let i = 0; i < maps.length; i += BATCH) {
    const chunk = maps.slice(i, i + BATCH);
    let ids = chunk.map(m => m.targetId);
    if (phase === 'patients') {
      // Keep any patient that now has a visit we did not import.
      const withVisits = await prisma.attendance.findMany({ where: { patientId: { in: ids } }, select: { patientId: true }, distinct: ['patientId'] });
      const blocked = new Set(withVisits.map(v => v.patientId));
      kept += blocked.size;
      ids = ids.filter(id => !blocked.has(id));
    }
    if (!apply) { removed += ids.length; continue; }
    const mapIds = chunk.filter(m => ids.includes(m.targetId)).map(m => m.id);
    await prisma.$transaction([
      phase === 'patients' ? prisma.patient.deleteMany({ where: { id: { in: ids } } }) : prisma.attendance.deleteMany({ where: { id: { in: ids } } }),
      prisma.legacyEntityMap.deleteMany({ where: { id: { in: mapIds } } }),
    ]);
    removed += ids.length;
    console.log(`Removed ${removed} / ${maps.length}`);
  }
  console.log(apply ? `Rolled back ${removed} ${phase}.` : `Dry run: would remove ${removed} ${phase}.`);
  if (kept) console.log(`${kept} patient(s) were kept because they have visits that were not imported.`);
}

main()
  .catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
