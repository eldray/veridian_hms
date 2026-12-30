import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { ArchiveReader } from '../migration/hospitalbooks/archiveLoader';
import { field, text } from '../migration/hospitalbooks/legacyRow';
import { buildDiagnosisClinicalReviewRegister, classifyDiagnosisMatch, diagnosisNameKey, normalizePlausibleIcd10Code } from './diagnosisCatalogueAuditHelpers';

const prisma = new PrismaClient();
const argValue = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;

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
    const key = normalizePlausibleIcd10Code(target.icdCode);
    if (key) targetsByCode.set(key, [...(targetsByCode.get(key) ?? []), target]);
  }

  const entries = diagnosisList.map(row => {
    const sourceId = text(field(row, 'Diagnosis_ID'));
    const name = text(field(row, 'Name')) ?? '';
    const rawCode = text(field(row, 'Code'));
    const nameMatches = targetsByName.get(diagnosisNameKey(name)) ?? [];
    const validLegacyCode = normalizePlausibleIcd10Code(rawCode);
    const codeMatches = validLegacyCode ? (targetsByCode.get(validLegacyCode) ?? []) : [];
    const count = sourceId ? usage.get(sourceId) ?? 0 : 0;
    const primaryCount = sourceId ? primaryUsage.get(sourceId) ?? 0 : 0;
    const codeDisagreements = nameMatches.filter(d => {
      const targetCode = normalizePlausibleIcd10Code(d.icdCode);
      return Boolean(validLegacyCode && targetCode && validLegacyCode !== targetCode);
    }).map(d => ({
      id: d.id, name: d.name, legacyCode: rawCode, veridianCode: d.icdCode,
    }));
    const isUnknownPlaceholder = diagnosisNameKey(name) === 'unknown' || name.trim().toUpperCase() === '<UNKNOWN>';
    return {
      legacyDiagnosisId: sourceId,
      legacyName: name,
      legacyIcdCode: rawCode,
      normalizedLegacyIcdCode: validLegacyCode,
      legacyCodeStatus: validLegacyCode ? 'plausible_format_unverified' : 'invalid_or_missing',
      legacyActiveValue: text(field(row, 'Active')),
      attendanceDiagnosisUsageCount: count,
      primaryAttendanceUsageCount: primaryCount,
      usedInAttendance: count > 0 || primaryCount > 0,
      isUnknownPlaceholder,
      classification: classifyDiagnosisMatch({
        nameMatchCount: nameMatches.length,
        validCodeMatchCount: codeMatches.length,
        hasValidLegacyCode: Boolean(validLegacyCode),
      }),
      exactNameCandidates: nameMatches.map(d => ({ id: d.id, name: d.name, icdCode: d.icdCode, isActive: d.isActive, isCurated: d.isCurated })),
      plausibleCodeCandidatesUnverified: codeMatches.map(d => ({ id: d.id, name: d.name, icdCode: d.icdCode, isActive: d.isActive, isCurated: d.isCurated })),
      nameMatchCodeDisagreements: codeDisagreements,
    };
  }).sort((a, b) => (b.attendanceDiagnosisUsageCount + (b.isUnknownPlaceholder ? 0 : b.primaryAttendanceUsageCount)) - (a.attendanceDiagnosisUsageCount + (a.isUnknownPlaceholder ? 0 : a.primaryAttendanceUsageCount)) || a.legacyName.localeCompare(b.legacyName));

  const duplicateLegacyNames = new Map<string, typeof entries>();
  for (const entry of entries) {
    const key = diagnosisNameKey(entry.legacyName);
    duplicateLegacyNames.set(key, [...(duplicateLegacyNames.get(key) ?? []), entry]);
  }
  const duplicateLegacyNameGroups = [...duplicateLegacyNames.values()].filter(group => group.length > 1).map(group => ({
    normalizedName: diagnosisNameKey(group[0].legacyName),
    sourceRecordCount: group.length,
    distinctLegacyIds: new Set(group.map(item => item.legacyDiagnosisId).filter(Boolean)).size,
    usedRecordCount: group.filter(item => item.usedInAttendance).length,
    attendanceDiagnosisUsageCount: group.reduce((sum, item) => sum + item.attendanceDiagnosisUsageCount, 0),
    primaryAttendanceUsageCount: group.reduce((sum, item) => sum + item.primaryAttendanceUsageCount, 0),
    legacyCodeVariants: [...new Set(group.map(item => item.normalizedLegacyIcdCode ?? '[invalid-or-missing]'))],
    entries: group.map(item => ({
      legacyDiagnosisId: item.legacyDiagnosisId,
      legacyName: item.legacyName,
      legacyIcdCode: item.legacyIcdCode,
      normalizedLegacyIcdCode: item.normalizedLegacyIcdCode,
      attendanceDiagnosisUsageCount: item.attendanceDiagnosisUsageCount,
      primaryAttendanceUsageCount: item.primaryAttendanceUsageCount,
    })),
  }));
  const unknownPlaceholderEntries = entries.filter(e => e.isUnknownPlaceholder);
  const summary = {
    runKey,
    sourceDiagnosisListRows: diagnosisList.length,
    distinctLegacyDiagnosisIds: new Set(entries.map(e => e.legacyDiagnosisId).filter(Boolean)).size,
    legacyAttendanceDiagnosisRows: attendanceDiagnoses.length,
    legacyDiagnosesUsed: entries.filter(e => e.usedInAttendance && !e.isUnknownPlaceholder).length,
    legacyDiagnosesUnused: entries.filter(e => !e.usedInAttendance && !e.isUnknownPlaceholder).length,
    exactNameMatches: entries.filter(e => e.classification === 'exact_name_match').length,
    ambiguousVeridianNameMatches: entries.filter(e => e.classification === 'ambiguous_duplicate_name_in_veridian').length,
    plausibleIcd10CodeOnlyUnverifiedMatches: entries.filter(e => e.classification === 'plausible_icd10_code_match_only_unverified').length,
    invalidOrMissingLegacyCodeWithoutNameMatch: entries.filter(e => e.classification === 'invalid_or_missing_legacy_code').length,
    missingFromVeridianWithPlausibleCode: entries.filter(e => e.classification === 'not_found_in_veridian').length,
    nameMatchCodeDisagreementEntries: entries.filter(e => e.nameMatchCodeDisagreements.length > 0).length,
    nameMatchCodeDisagreementCount: entries.reduce((sum, e) => sum + e.nameMatchCodeDisagreements.length, 0),
    targetDiagnosisCount: targetDiagnoses.length,
    duplicateLegacyNameGroups: duplicateLegacyNameGroups.length,
    unknownPlaceholder: {
      sourceRecordCount: unknownPlaceholderEntries.length,
      attendanceDiagnosisUsageCount: unknownPlaceholderEntries.reduce((sum, e) => sum + e.attendanceDiagnosisUsageCount, 0),
      primaryAttendanceUsageCount: unknownPlaceholderEntries.reduce((sum, e) => sum + e.primaryAttendanceUsageCount, 0),
      note: 'Placeholder references are not evidence of a clinically recorded diagnosis and must not be migrated as a diagnosis.',
    },
    note: 'READ ONLY. Veridian is the trusted diagnosis catalogue. HospitalBooks codes are unverified evidence only, even when their format is plausible. This report does not approve mappings, validate ICD-10 codes, create diagnoses, or migrate attendance diagnoses.',
  };
  const clinicalReviewRegister = buildDiagnosisClinicalReviewRegister(entries);\n  const report = { generatedAt: new Date().toISOString(), summary, entries, duplicateLegacyNameGroups, clinicalReviewRegister };
  const outDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, `legacy-diagnosis-catalogue-audit-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  await writeFile(outFile, JSON.stringify(report, null, 2), 'utf8');
  console.log('HospitalBooks diagnosis catalogue audit (READ ONLY)');
  console.log(JSON.stringify({ ...summary, clinicalReviewRegister: { totalRows: clinicalReviewRegister.totalRows, usedRows: clinicalReviewRegister.usedRows, unusedRows: clinicalReviewRegister.unusedRows, pendingRows: clinicalReviewRegister.pendingRows, excludedUnknownPlaceholderRows: clinicalReviewRegister.excludedUnknownPlaceholderRows } }, null, 2));
  console.log(`Full report: ${path.relative(process.cwd(), outFile)}`);
  console.log('No database records were changed.');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { await prisma.$disconnect(); });
