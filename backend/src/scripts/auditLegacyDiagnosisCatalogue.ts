import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { ArchiveReader } from '../migration/hospitalbooks/archiveLoader';
import { field, text } from '../migration/hospitalbooks/legacyRow';

const prisma = new PrismaClient();
const argValue = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;

/** Conservative text key: formatting-only differences match; clinical synonyms do not. */
export function diagnosisNameKey(value: string): string {
  return value.normalize('NFKC').trim().toLocaleLowerCase().replace(/[\\s\\p{P}\\p{S}]+/gu, '');
}

async function main() {
  const runKey = argValue('run-key');
  const database = process.env.LEGACY_SQLSERVER_DATABASE;
  if (!runKey) throw new Error('Supply --run-key=<completed archive run>.');
  if (!database) throw new Error('Missing LEGACY_SQLSERVER_DATABASE in .env');

  const reader = new ArchiveReader(prisma, database, runKey);
  const [diagnosisList, attendanceDiagnoses, attendances, targetDiagnoses] = await Promise.all([
    reader.load('Diagnosis_List'),
    reader.load('Attendance_Diagnosis'),
    reader.load('Attendance'),
    prisma.diagnosis.findMany({ select: { id: true, name: true, icdCode: true, isActive: true, isCurated: true } }),
  ]);

  const usage = new Map<string, number>();
  for (const row of attendanceDiagnoses) {
    const id = text(field(row, 'Diagnosis_ID'));
    if (id) usage.set(id, (usage.get(id) ?? 0) + 1);
  }
  const primaryUsage = new Map<string, number>();
  for (const row of attendances) {
    const id = text(field(row, 'Diagnosis_ID'));
    if (id && id !== '0') primaryUsage.set(id, (primaryUsage.get(id) ?? 0) + 1);
  }

  const targetsByName = new Map<string, typeof targetDiagnoses>();
  for (const target of targetDiagnoses) {
    const key = diagnosisNameKey(target.name);
    targetsByName.set(key, [...(targetsByName.get(key) ?? []), target]);
  }
  const targetsByCode = new Map<string, typeof targetDiagnoses>();
  for (const target of targetDiagnoses) {
    const key = target.icdCode.trim().replace(/\\s+/g, '').toUpperCase();
    targetsByCode.set(key, [...(targetsByCode.get(key) ?? []), target]);
  }

  const entries = diagnosisList.map(row => {
    const sourceId = text(field(row, 'Diagnosis_ID'));
    const name = text(field(row, 'Name')) ?? '';
    const rawCode = text(field(row, 'Code'));
    const nameMatches = targetsByName.get(diagnosisNameKey(name)) ?? [];
    const codeKey = (rawCode ?? '').replace(/\\s+/g, '').toUpperCase();
    const codeMatches = codeKey ? (targetsByCode.get(codeKey) ?? []) : [];
    const count = sourceId ? usage.get(sourceId) ?? 0 : 0;
    const primaryCount = sourceId ? primaryUsage.get(sourceId) ?? 0 : 0;
    let classification: string;
    if (nameMatches.length === 1) classification = 'exact_name_match';
    else if (nameMatches.length > 1) classification = 'ambiguous_duplicate_name_in_veridian';
    else if (codeMatches.length) classification = 'legacy_code_matches_only_unverified';
    else classification = 'not_found_in_veridian';
    return {
      legacyDiagnosisId: sourceId,
      legacyName: name,
      legacyIcdCode: rawCode,
      legacyActiveValue: text(field(row, 'Active')),
      attendanceDiagnosisUsageCount: count,
      primaryAttendanceUsageCount: primaryCount,
      usedInAttendance: count > 0 || primaryCount > 0,
      classification,
      exactNameCandidates: nameMatches.map(d => ({ id: d.id, name: d.name, icdCode: d.icdCode, isActive: d.isActive, isCurated: d.isCurated })),
      legacyCodeCandidatesUnverified: codeMatches.map(d => ({ id: d.id, name: d.name, icdCode: d.icdCode, isActive: d.isActive, isCurated: d.isCurated })),
    };
  }).sort((a, b) => b.attendanceDiagnosisUsageCount - a.attendanceDiagnosisUsageCount || a.legacyName.localeCompare(b.legacyName));

  const duplicateLegacyNames = new Map<string, typeof entries>();
  for (const entry of entries) {
    const key = diagnosisNameKey(entry.legacyName);
    duplicateLegacyNames.set(key, [...(duplicateLegacyNames.get(key) ?? []), entry]);
  }
  const duplicateLegacyNameGroups = [...duplicateLegacyNames.values()].filter(group => group.length > 1).map(group => ({
    normalizedName: diagnosisNameKey(group[0].legacyName),
    entries: group.map(item => ({ legacyDiagnosisId: item.legacyDiagnosisId, legacyName: item.legacyName, legacyIcdCode: item.legacyIcdCode, usageCount: item.attendanceDiagnosisUsageCount })),
  }));
  const summary = {
    runKey,
    sourceDiagnosisListRows: diagnosisList.length,
    distinctLegacyDiagnosisIds: new Set(entries.map(e => e.legacyDiagnosisId).filter(Boolean)).size,
    legacyAttendanceDiagnosisRows: attendanceDiagnoses.length,
    legacyDiagnosesUsed: entries.filter(e => e.usedInAttendance).length,
    legacyDiagnosesUnused: entries.filter(e => !e.usedInAttendance).length,
    exactNameMatches: entries.filter(e => e.classification === 'exact_name_match').length,
    ambiguousVeridianNameMatches: entries.filter(e => e.classification === 'ambiguous_duplicate_name_in_veridian').length,
    legacyCodeOnlyUnverifiedMatches: entries.filter(e => e.classification === 'legacy_code_matches_only_unverified').length,
    missingFromVeridian: entries.filter(e => e.classification === 'not_found_in_veridian').length,
    targetDiagnosisCount: targetDiagnoses.length,
    duplicateLegacyNameGroups: duplicateLegacyNameGroups.length,
    note: 'READ ONLY. Veridian is the trusted diagnosis catalogue. HospitalBooks ICD codes are included as unverified evidence only; this report does not approve mappings, validate ICD-10 codes, create diagnoses, or migrate attendance diagnoses.',
  };
  const report = { generatedAt: new Date().toISOString(), summary, entries, duplicateLegacyNameGroups };
  const outDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, `legacy-diagnosis-catalogue-audit-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  await writeFile(outFile, JSON.stringify(report, null, 2), 'utf8');
  console.log('HospitalBooks diagnosis catalogue audit (READ ONLY)');
  console.log(JSON.stringify(summary, null, 2));
  console.log(`Full report: ${path.relative(process.cwd(), outFile)}`);
  console.log('No database records were changed.');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { await prisma.$disconnect(); });
