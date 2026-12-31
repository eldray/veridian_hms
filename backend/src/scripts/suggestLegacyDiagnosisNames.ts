import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { ArchiveReader } from '../migration/hospitalbooks/archiveLoader';
import { field, text } from '../migration/hospitalbooks/legacyRow';
import { diagnosisNameKey, resolveLegacyDiagnosisMatch } from '../migration/hospitalbooks/diagnosisMapper';
import { suggestDiagnosisMatches } from '../migration/hospitalbooks/diagnosisFuzzy';

/**
 * READ ONLY. For every legacy diagnosis that has no exact (or already approved) name match in Veridian, suggest the
 * closest Veridian diagnosis NAMES, tolerating spelling mistakes. ICD codes are shown for information only.
 *
 *   npm run legacy:diagnosis-name-suggestions -- --run-key=<archive run>
 *
 * Output (git-ignored): backend/tmp/legacy-diagnosis-name-suggestions-<stamp>.csv and .json.
 * Review the CSV, put Y in the "approve" column, then run `npm run legacy:diagnosis-name-approve -- --csv=<file>`.
 */
const prisma = new PrismaClient();
const argValue = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const csvCell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;

async function main() {
  const runKey = argValue('run-key');
  const database = process.env.LEGACY_SQLSERVER_DATABASE;
  if (!runKey) throw new Error('Supply --run-key=<completed archive run>.');
  if (!database) throw new Error('Missing LEGACY_SQLSERVER_DATABASE in .env');
  const reader = new ArchiveReader(prisma, database, runKey);
  const [list, attendanceDiagnoses, attendances, targets] = await Promise.all([
    reader.load('Diagnosis_List'), reader.load('Attendance_Diagnosis'), reader.load('Attendance'),
    prisma.diagnosis.findMany({ select: { id: true, name: true, icdCode: true } }),
  ]);
  const usage = new Map<string, number>();
  for (const row of attendanceDiagnoses) { const id = text(field(row, 'Diagnosis_ID')); if (id) usage.set(id, (usage.get(id) ?? 0) + 1); }
  for (const row of attendances) { const id = text(field(row, 'Diagnosis_ID')); if (id && id !== '0') usage.set(id, (usage.get(id) ?? 0) + 1); }

  const targetIcd = new Map(targets.map(t => [t.id, t.icdCode] as const));
  const alreadyMapped = new Set((await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'Diagnosis_List' }, select: { sourceKey: true } })).map(m => m.sourceKey));
  const targetsByKey = new Map<string, typeof targets>();
  for (const t of targets) targetsByKey.set(diagnosisNameKey(t.name), [...(targetsByKey.get(diagnosisNameKey(t.name)) ?? []), t]);
  let skippedAlreadyMapped = 0;
  const rows: Array<Record<string, unknown>> = [];
  const tierCounts: Record<string, number> = { spelling: 0, likely: 0, possible: 0, none: 0 };
  for (const row of list) {
    const id = text(field(row, 'Diagnosis_ID')); const name = text(field(row, 'Name')) ?? '';
    if (!id || !name || diagnosisNameKey(name) === 'unknown' || name.toUpperCase() === '<UNKNOWN>') continue;
    if (resolveLegacyDiagnosisMatch(name, targets.map(t => ({ id: t.id, name: t.name, icdCode: t.icdCode })))) continue;
    if (alreadyMapped.has(id)) { skippedAlreadyMapped++; continue; }
    const duplicates = targetsByKey.get(diagnosisNameKey(name)) ?? [];
    if (duplicates.length > 1) {
      // Veridian itself holds the same name more than once, so a name match is ambiguous. Needs a catalogue clean-up, not a spelling fix.
      tierCounts.duplicate_in_veridian = (tierCounts.duplicate_in_veridian ?? 0) + 1;
      rows.push({
        legacyDiagnosisId: id, legacyName: name, legacyIcdCode_infoOnly: text(field(row, 'Code')), usedOnRecords: usage.get(id) ?? 0,
        tier: 'duplicate_in_veridian', suggestion1: duplicates[0].name, suggestion1Score: 1, suggestion1Icd_infoOnly: '',
        suggestion1Warning: `Veridian has ${duplicates.length} diagnoses with this exact name (ICD ${duplicates.map(d => d.icdCode).join(' / ')}). Merge the duplicates in the catalogue first.`,
        suggestion2: '', suggestion3: '', approve: '',
      });
      continue;
    }
    const { candidates } = suggestDiagnosisMatches(name, targets);
    const best = candidates[0];
    tierCounts[best?.tier ?? 'none']++;
    rows.push({
      legacyDiagnosisId: id, legacyName: name, legacyIcdCode_infoOnly: text(field(row, 'Code')), usedOnRecords: usage.get(id) ?? 0,
      tier: best?.tier ?? 'none',
      suggestion1: best?.targetName ?? '', suggestion1Score: best?.score ?? '', suggestion1Icd_infoOnly: best ? targetIcd.get(best.targetId) ?? '' : '',
      suggestion1Warning: best?.qualifierConflict.length ? `differs on: ${best.qualifierConflict.join(', ')}` : '',
      suggestion2: candidates[1]?.targetName ?? '', suggestion3: candidates[2]?.targetName ?? '', approve: '',
    });
  }
  rows.sort((a, b) => String(a.tier).localeCompare(String(b.tier)) || Number(b.usedOnRecords) - Number(a.usedOnRecords));
  const outDir = path.resolve(process.cwd(), 'tmp'); await mkdir(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const headers = Object.keys(rows[0] ?? { legacyName: '' });
  const csvPath = path.join(outDir, `legacy-diagnosis-name-suggestions-${stamp}.csv`);
  await writeFile(csvPath, [headers.join(','), ...rows.map(r => headers.map(h => csvCell(r[h])).join(','))].join('\n'), 'utf8');
  await writeFile(path.join(outDir, `legacy-diagnosis-name-suggestions-${stamp}.json`), JSON.stringify({ runKey, tierCounts, rows }, null, 2), 'utf8');
  console.log('Legacy diagnosis name suggestions (READ ONLY)');
  console.log(JSON.stringify({ unmatchedLegacyDiagnoses: rows.length, skippedAlreadyImported: skippedAlreadyMapped, tierCounts, usedOnRecords: rows.filter(r => Number(r.usedOnRecords) > 0).length, csv: path.relative(process.cwd(), csvPath) }, null, 2));
  console.log('Tiers: spelling = same words with typos (safe to bulk-approve after a skim); likely = close wording; possible = needs a doctor; none = no candidate; duplicate_in_veridian = Veridian has the same name twice (clean up the catalogue first).');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
