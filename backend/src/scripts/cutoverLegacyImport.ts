import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { ArchiveReader } from '../migration/hospitalbooks/archiveLoader';
import { buildLookups } from '../migration/hospitalbooks/patientMapper';
import { planPatients } from '../migration/hospitalbooks/patientPlanner';
import { assertApplyAllowed } from '../migration/hospitalbooks/targetGuard';

/**
 * Cutover import from the HospitalBooks archive into Veridian, one phase at a time.
 *
 *   npm run legacy:cutover -- --phase=patients --run-key=<archive run>            (dry run, writes nothing)
 *   npm run legacy:cutover -- --phase=patients --run-key=<run> --apply --confirm-target=<database name>
 *
 * Safe to rerun: legacy rows already in legacy_entity_map are skipped. Existing Veridian records are never overwritten.
 * Run against a TEST copy first; never rehearse against the live hospital database.
 */

const prisma = new PrismaClient();
const argValue = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const BATCH = 500;

async function runPatients(reader: ArchiveReader, runKey: string, apply: boolean) {
  const [patients, cards, otherInfo] = await Promise.all([
    reader.load('Patients'), reader.load('Patient_Cards'), reader.load('Patient_Other_Info', { optional: true }),
  ]);
  const lookupNames = ['Marital_Status', 'Occupation', 'Education_Level', 'Blood_Groups', 'Titles', 'Patient_Status', 'Payment_Modes', 'Relations'];
  const lookupTables: Record<string, any[]> = {};
  for (const name of lookupNames) lookupTables[name] = await reader.load(name, { optional: true });

  const mapped = await prisma.legacyEntityMap.findMany({
    where: { sourceSystem: 'hospitalbooks', sourceTable: 'Patients' },
    select: { sourceKey: true, targetId: true },
  });
  const existing = await prisma.patient.findMany({ select: { folderNumber: true } });

  const plan = planPatients({
    patients, cards, otherInfo,
    lookups: buildLookups(lookupTables),
    alreadyMapped: new Map(mapped.map(m => [m.sourceKey, m.targetId])),
    existingFolders: new Set(existing.map(p => p.folderNumber)),
    now: new Date(),
    newId: () => randomUUID(),
  });

  console.log('Patients phase plan');
  console.log(JSON.stringify(plan.summary, null, 2));

  const outDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const reportPath = path.join(outDir, `cutover-patients-${apply ? 'apply' : 'dryrun'}-${stamp}.json`);
  // The report holds legacy ids and issue codes only, never names or contact details.
  await writeFile(reportPath, JSON.stringify({
    runKey, apply, summary: plan.summary,
    conflicts: plan.items.filter(i => i.action === 'conflict').map(i => ({ legacyPatientId: i.sourceKey, issues: i.issues })),
    errors: plan.items.filter(i => i.action === 'error').map(i => ({ legacyPatientId: i.sourceKey, issues: i.issues })),
    flagged: plan.items.filter(i => i.action === 'create' && i.issues.length).map(i => ({ legacyPatientId: i.sourceKey, issues: i.issues })),
  }, null, 2), 'utf8');
  console.log(`Report: ${path.relative(process.cwd(), reportPath)}`);

  if (!apply) {
    console.log('Dry run only. Nothing was written.');
    return;
  }

  const toCreate = plan.items.filter(i => i.action === 'create' && i.data && i.targetId);
  let created = 0;
  for (let i = 0; i < toCreate.length; i += BATCH) {
    const chunk = toCreate.slice(i, i + BATCH);
    await prisma.$transaction([
      prisma.patient.createMany({
        data: chunk.map(item => ({ id: item.targetId!, ...item.data!, insuranceDetails: item.data!.insuranceDetails as any, additionalInfo: item.data!.additionalInfo as any })),
      }),
      prisma.legacyEntityMap.createMany({
        data: chunk.map(item => ({ sourceTable: 'Patients', sourceKey: item.sourceKey, targetModel: 'Patient', targetId: item.targetId!, runKey })),
      }),
    ]);
    created += chunk.length;
    console.log(`Created ${created} / ${toCreate.length}`);
  }

  const mappedAfter = await prisma.legacyEntityMap.count({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'Patients' } });
  console.log(`Reconciliation: ${plan.summary.sourceRows} legacy patients; ${mappedAfter} mapped; ${plan.summary.conflicts} conflicts and ${plan.summary.errors} errors need review.`);
}

const PHASES: Record<string, (reader: ArchiveReader, runKey: string, apply: boolean) => Promise<void>> = {
  patients: runPatients,
};

async function main() {
  const phase = argValue('phase');
  const runKey = argValue('run-key');
  const apply = process.argv.includes('--apply');
  const database = process.env.LEGACY_SQLSERVER_DATABASE;
  if (!phase || !PHASES[phase]) throw new Error(`Use --phase=<${Object.keys(PHASES).join('|')}>`);
  if (!runKey) throw new Error('Use --run-key=<archive run key>');
  if (!database) throw new Error('Missing LEGACY_SQLSERVER_DATABASE');

  const target = assertApplyAllowed({ apply, confirmTarget: argValue('confirm-target') });
  console.log(`Cutover import: phase ${phase}, archive ${database}/${runKey}, target database "${target}", ${apply ? 'APPLY' : 'dry run'}`);
  await PHASES[phase](new ArchiveReader(prisma, database, runKey), runKey, apply);
}

main()
  .catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
