import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';
import { ArchiveReader } from '../migration/hospitalbooks/archiveLoader';
import { buildMedicationLookups, mapMedicationDirections } from '../migration/hospitalbooks/medicationMapper';
import { assertApplyAllowed } from '../migration/hospitalbooks/targetGuard';
import { field, text, type LegacyRow } from '../migration/hospitalbooks/legacyRow';

const prisma = new PrismaClient();
const RUN_KEY = 'hospitalbooks-recopy-2026-12-17';
const BATCH = 400;
const argValue = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const apply = process.argv.includes('--apply');

type Directions = { dosage: string | null; frequency: string | null; route: string | null };
type RepairRow = Directions & { id: string; old: Directions };

function oldImportedDirections(row: LegacyRow, lookups: ReturnType<typeof buildMedicationLookups>): Directions {
  const dosageText = text(field(row, 'DosageID')) ? lookups.dosage.get(text(field(row, 'DosageID'))!) ?? null : null;
  const dose = text(field(row, 'Dose'));
  const frequencyId = text(field(row, 'Frequency'));
  const routeId = text(field(row, 'ROAID'));
  const usableDosageLabel = dosageText && !/^(?:unspecified|not specified|none|n\/?a|null|-)$/i.test(dosageText.trim())
    ? dosageText
    : null;
  const routeValue = routeId ? lookups.route.get(routeId) ?? null : null;
  return {
    dosage: dose ?? usableDosageLabel,
    frequency: frequencyId ? lookups.originalFrequency.get(frequencyId) ?? null : null,
    route: routeValue && !/^(?:unspecified|not specified|none|n\/?a|null|-)$/i.test(routeValue.trim()) ? routeValue : null,
  };
}

const same = (a: Directions, b: Directions) =>
  a.dosage === b.dosage && a.frequency === b.frequency && a.route === b.route;

async function main() {
  if (argValue('run-key') !== RUN_KEY) throw new Error(`This guarded repair only supports --run-key=${RUN_KEY}`);
  const target = assertApplyAllowed({ apply, confirmTarget: argValue('confirm-target') });
  if (apply && !process.argv.includes('--backed-up')) throw new Error('Apply requires --backed-up after taking a Veridian database backup.');
  const database = process.env.LEGACY_SQLSERVER_DATABASE;
  if (!database) throw new Error('Missing LEGACY_SQLSERVER_DATABASE; this repair reads only the completed archive.');

  const reader = new ArchiveReader(prisma, database, RUN_KEY);
  const [requests, products, types, packages, packageUnits, dosages, frequencies, routes, forms] = await Promise.all([
    reader.load('attendance_product_requests'),
    reader.load('Products', { optional: true }),
    reader.load('Product_Types', { optional: true }),
    reader.load('Product_Packages', { optional: true }),
    reader.load('Packages', { optional: true }),
    reader.load('DosageTable', { optional: true }),
    reader.load('FrequencyTable', { optional: true }),
    reader.load('ROATable', { optional: true }),
    reader.load('ProductFormTable', { optional: true }),
  ]);
  const lookups = buildMedicationLookups({
    Products: products, Product_Types: types, Product_Packages: packages, Packages: packageUnits,
    DosageTable: dosages, FrequencyTable: frequencies, ROATable: routes, ProductFormTable: forms,
  });
  const sourceByKey = new Map(requests.map(row => [text(field(row, 'request_id')) ?? '', row]));
  const mappings = await prisma.legacyEntityMap.findMany({
    where: { sourceSystem: 'hospitalbooks', sourceTable: 'attendance_product_requests', targetModel: 'Medication', runKey: RUN_KEY },
    select: { sourceKey: true, targetId: true },
  });
  const targetIds = mappings.map(row => row.targetId).filter((id): id is string => Boolean(id));
  const medicationById = new Map<string, Directions>();
  for (let i = 0; i < targetIds.length; i += BATCH) {
    const rows = await prisma.medication.findMany({
      where: { id: { in: targetIds.slice(i, i + BATCH) } },
      select: { id: true, dosage: true, frequency: true, route: true },
    });
    for (const row of rows) medicationById.set(row.id, { dosage: row.dosage, frequency: row.frequency, route: row.route });
  }

  const changes: RepairRow[] = [];
  let alreadyCorrect = 0, manuallyChanged = 0, missingSource = 0, missingTarget = 0;
  for (const mapping of mappings) {
    const source = sourceByKey.get(mapping.sourceKey);
    const current = mapping.targetId ? medicationById.get(mapping.targetId) : undefined;
    if (!source) { missingSource++; continue; }
    if (!mapping.targetId || !current) { missingTarget++; continue; }
    const old = oldImportedDirections(source, lookups);
    const next = mapMedicationDirections(source, lookups);
    if (same(current, next)) { alreadyCorrect++; continue; }
    if (!same(current, old)) { manuallyChanged++; continue; }
    changes.push({ id: mapping.targetId, old, ...next });
  }

  const outDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outDir, { recursive: true });
  const reportPath = path.join(outDir, `legacy-prescription-directions-${apply ? 'apply' : 'dryrun'}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  const audit = {
    runKey: RUN_KEY, target, apply, archiveRequests: requests.length, mappedRows: mappings.length,
    eligibleForCorrection: changes.length, alreadyCorrect, manuallyChanged, missingSource, missingTarget,
  };
  console.log('Legacy prescription directions repair');
  console.log(JSON.stringify(audit, null, 2));

  let changed = 0;
  if (apply) {
    for (let i = 0; i < changes.length; i += BATCH) {
      const chunk = changes.slice(i, i + BATCH);
      const values = Prisma.join(chunk.map(row => Prisma.sql`(${row.id}, ${row.old.dosage}, ${row.old.frequency}, ${row.old.route}, ${row.dosage}, ${row.frequency}, ${row.route})`));
      changed += await prisma.$executeRaw(Prisma.sql`
        UPDATE "Medication" AS m
        SET "dosage" = v.new_dosage,
            "frequency" = v.new_frequency,
            "route" = v.new_route,
            "updatedAt" = NOW()
        FROM (VALUES ${values}) AS v(id, old_dosage, old_frequency, old_route, new_dosage, new_frequency, new_route)
        WHERE m.id = v.id
          AND m."dosage" IS NOT DISTINCT FROM v.old_dosage
          AND m."frequency" IS NOT DISTINCT FROM v.old_frequency
          AND m."route" IS NOT DISTINCT FROM v.old_route
      `);
    }
  }
  const result = { ...audit, changed, dryRun: !apply };
  await writeFile(reportPath, JSON.stringify(result, null, 2), 'utf8');
  console.log(`Report: ${path.relative(process.cwd(), reportPath)}`);
  console.log(JSON.stringify(result, null, 2));
  if (apply && changed !== changes.length) throw new Error(`Expected to repair ${changes.length} rows but updated ${changed}. Review the report.`);
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
