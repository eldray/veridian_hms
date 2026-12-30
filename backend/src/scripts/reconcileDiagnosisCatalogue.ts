import 'dotenv/config';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '../..');

type DiagnosisRow = {
  id?: string;
  name: string;
  icdCode: string;
  description?: string | null;
  isActive?: boolean;
  isCurated?: boolean;
  morbidityGroup?: string;
  isChronic?: boolean;
  requiresAuthorization?: boolean;
  isNHISCovered?: boolean;
  tariffCode?: string | null;
};

const comparableFields = [
  'isActive',
  'isCurated',
  'description',
  'morbidityGroup',
  'isChronic',
  'requiresAuthorization',
  'isNHISCovered',
] as const;

export const diagnosisCodeKey = (value: unknown) => String(value ?? '').trim().toUpperCase();
export const diagnosisNameKey = (value: unknown) =>
  String(value ?? '').normalize('NFKC').toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

function groupBy<T>(rows: T[], keyOf: (row: T) => string) {
  const result = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    result.set(key, [...(result.get(key) ?? []), row]);
  }
  return result;
}

function duplicateCodeGroups(rows: DiagnosisRow[]) {
  return [...groupBy(rows, row => diagnosisCodeKey(row.icdCode)).entries()]
    .filter(([code, group]) => code && group.length > 1)
    .map(([icdCode, group]) => ({ icdCode, rows: group }));
}

function duplicateNameDifferentCodeGroups(rows: DiagnosisRow[]) {
  return [...groupBy(rows, row => diagnosisNameKey(row.name)).entries()]
    .filter(([name, group]) => name && new Set(group.map(row => diagnosisCodeKey(row.icdCode))).size > 1)
    .map(([normalizedName, group]) => ({
      normalizedName,
      distinctCodes: [...new Set(group.map(row => diagnosisCodeKey(row.icdCode)))].sort(),
      rows: group,
    }));
}

export function buildDiagnosisCatalogueReconciliation(args: {
  seed: DiagnosisRow[];
  live: DiagnosisRow[];
  generatedAt?: string;
}) {
  const seedByCode = groupBy(args.seed, row => diagnosisCodeKey(row.icdCode));
  const liveByCode = groupBy(args.live, row => diagnosisCodeKey(row.icdCode));
  const seedCodes = new Set(seedByCode.keys());
  const liveCodes = new Set(liveByCode.keys());
  const liveOnlyCodes = [...liveCodes].filter(code => code && !seedCodes.has(code)).sort();
  const seedOnlyCodes = [...seedCodes].filter(code => code && !liveCodes.has(code)).sort();

  const sameCodeDifferentNames = [...seedCodes]
    .filter(code => code && liveByCode.has(code))
    .flatMap(icdCode => {
      const seedRows = seedByCode.get(icdCode) ?? [];
      const liveRows = liveByCode.get(icdCode) ?? [];
      return seedRows.flatMap(seedRow => liveRows
        .filter(liveRow => diagnosisNameKey(seedRow.name) !== diagnosisNameKey(liveRow.name))
        .map(liveRow => ({ icdCode, seed: seedRow, live: liveRow })));
    });

  const sharedCodeFieldDifferences: Array<{
    icdCode: string;
    seedName: string;
    liveName: string;
    differences: Array<{ field: string; seedValue: unknown; liveValue: unknown }>;
  }> = [];
  for (const icdCode of seedCodes) {
    if (!icdCode || !liveByCode.has(icdCode)) continue;
    for (const seedRow of seedByCode.get(icdCode) ?? []) {
      for (const liveRow of liveByCode.get(icdCode) ?? []) {
        const differences: Array<{ field: string; seedValue: unknown; liveValue: unknown }> = [];
        for (const field of comparableFields) {
          const seedValue = seedRow[field];
          const liveValue = liveRow[field];
          if (seedValue !== undefined && seedValue !== liveValue) {
            differences.push({ field, seedValue: seedValue ?? null, liveValue: liveValue ?? null });
          }
        }
        if (differences.length) {
          sharedCodeFieldDifferences.push({ icdCode, seedName: seedRow.name, liveName: liveRow.name, differences });
        }
      }
    }
  }

  const seedByName = groupBy(args.seed, row => diagnosisNameKey(row.name));
  const liveByName = groupBy(args.live, row => diagnosisNameKey(row.name));
  const seedNames = new Set([...seedByName.keys()].filter(Boolean));
  const liveNames = new Set([...liveByName.keys()].filter(Boolean));
  const liveOnlyNames = [...liveNames].filter(name => !seedNames.has(name)).sort();
  const seedOnlyNames = [...seedNames].filter(name => !liveNames.has(name)).sort();
  const sharedNameDifferentCodes = [...seedNames]
    .filter(name => liveByName.has(name))
    .flatMap(normalizedName => {
      const seedRows = seedByName.get(normalizedName) ?? [];
      const liveRows = liveByName.get(normalizedName) ?? [];
      const seedNameCodes = [...new Set(seedRows.map(row => diagnosisCodeKey(row.icdCode)))].sort();
      const liveNameCodes = [...new Set(liveRows.map(row => diagnosisCodeKey(row.icdCode)))].sort();
      if (seedNameCodes.length === liveNameCodes.length && seedNameCodes.every((code, index) => code === liveNameCodes[index])) return [];
      return [{ normalizedName, seedCodes: seedNameCodes, liveCodes: liveNameCodes, seedRows, liveRows }];
    });

  const seedUniqueCodes = seedCodes.size;
  const liveUniqueCodes = liveCodes.size;
  return {
    generatedAt: args.generatedAt ?? new Date().toISOString(),
    status: 'read_only_reconciliation_no_database_writes',
    source: {
      seedFile: 'backend/src/data/diagnoses.json',
      liveTable: 'public."Diagnosis"',
      comparisonKey: 'conservative normalized diagnosis name first; ICD-10 codes compared separately to expose same-name code disagreements',
    },
    summary: {
      seedRows: args.seed.length,
      seedUniqueCodes,
      liveRows: args.live.length,
      liveUniqueCodes,
      liveMinusSeedRows: args.live.length - args.seed.length,
      liveMinusSeedUniqueCodes: liveUniqueCodes - seedUniqueCodes,
      liveOnlyCodeCount: liveOnlyCodes.length,
      seedOnlyCodeCount: seedOnlyCodes.length,
      sameCodeDifferentNamePairCount: sameCodeDifferentNames.length,
      liveDuplicateCodeGroups: duplicateCodeGroups(args.live).length,
      seedDuplicateCodeGroups: duplicateCodeGroups(args.seed).length,
      liveDuplicateNormalizedNameDifferentCodeGroups: duplicateNameDifferentCodeGroups(args.live).length,
      seedDuplicateNormalizedNameDifferentCodeGroups: duplicateNameDifferentCodeGroups(args.seed).length,
      sharedCodeFieldDifferenceRows: sharedCodeFieldDifferences.length,
      liveOnlyNameGroupCount: liveOnlyNames.length,
      liveOnlyNameRowCount: liveOnlyNames.reduce((sum, name) => sum + (liveByName.get(name)?.length ?? 0), 0),
      seedOnlyNameGroupCount: seedOnlyNames.length,
      seedOnlyNameRowCount: seedOnlyNames.reduce((sum, name) => sum + (seedByName.get(name)?.length ?? 0), 0),
      sharedNormalizedNameGroupCount: [...seedNames].filter(name => liveNames.has(name)).length,
      sameNameDifferentCodeGroupCount: sharedNameDifferentCodes.length,
    },
    liveOnly: liveOnlyCodes.flatMap(icdCode => (liveByCode.get(icdCode) ?? []).map(row => ({ ...row, icdCode }))),
    seedOnly: seedOnlyCodes.flatMap(icdCode => (seedByCode.get(icdCode) ?? []).map(row => ({ ...row, icdCode }))),
    sameCodeDifferentNames,
    nameReconciliation: {
      liveOnly: liveOnlyNames.map(normalizedName => ({ normalizedName, rows: liveByName.get(normalizedName) ?? [] })),
      seedOnly: seedOnlyNames.map(normalizedName => ({ normalizedName, rows: seedByName.get(normalizedName) ?? [] })),
      sameNameDifferentCodes: sharedNameDifferentCodes,
    },
    sharedCodeFieldDifferences,
    duplicateCodes: {
      live: duplicateCodeGroups(args.live),
      seed: duplicateCodeGroups(args.seed),
    },
    duplicateNormalizedNamesWithDifferentCodes: {
      live: duplicateNameDifferentCodeGroups(args.live),
      seed: duplicateNameDifferentCodeGroups(args.seed),
    },
    safety: {
      databaseWritesPerformed: false,
      seedFileModified: false,
      seederInvoked: false,
      note: 'This command only reads the live Diagnosis table and diagnoses.json. It does not call seed:core, create/update/delete catalogue rows, or change operational records.',
    },
  };
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set; refusing to run without an explicit Veridian database connection.');
  const seedPath = path.join(backendRoot, 'src/data/diagnoses.json');
  const seed = JSON.parse(await readFile(seedPath, 'utf8')) as DiagnosisRow[];
  if (!Array.isArray(seed)) throw new Error(`Expected an array in ${seedPath}`);

  // Deliberately use findMany only: no create/update/delete/upsert or seed helper is imported.
  const live = await prisma.diagnosis.findMany({
    select: {
      id: true,
      name: true,
      icdCode: true,
      description: true,
      isActive: true,
      isCurated: true,
      morbidityGroup: true,
      isChronic: true,
      requiresAuthorization: true,
      isNHISCovered: true,
      tariffCode: true,
    },
    orderBy: [{ icdCode: 'asc' }, { name: 'asc' }],
  });
  const report = buildDiagnosisCatalogueReconciliation({ seed, live });
  const outDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, `diagnosis-catalogue-live-reconciliation-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  await writeFile(outFile, JSON.stringify(report, null, 2), 'utf8');
  console.log('Veridian diagnosis catalogue reconciliation (READ ONLY)');
  console.log(JSON.stringify({ output: outFile, ...report.summary, status: report.status }, null, 2));
  console.log('No database records or seed files were changed.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
    .catch(error => { console.error(error); process.exitCode = 1; })
    .finally(async () => { await prisma.$disconnect(); });
}
