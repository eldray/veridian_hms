import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { legacyDiagnosisReviewDecisions } from './legacyDiagnosisCatalogueReviewDecisions.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '../..');
const arg = (name: string) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;

type AuditEntry = {
  legacyDiagnosisId: string | null;
  legacyName: string;
  legacyIcdCode: string | null;
  attendanceDiagnosisUsageCount: number;
  primaryAttendanceUsageCount: number;
  classification: string;
};
type CatalogueRow = { name: string; icdCode: string };
type Decision = (typeof legacyDiagnosisReviewDecisions)[number];

export function buildLegacyDiagnosisCatalogueReview(args: {
  audit: { generatedAt?: string; summary: Record<string, any>; entries: AuditEntry[] };
  seedCatalogue: CatalogueRow[];
  whoCatalogue: [string, string][];
}) {
  const who = new Map(args.whoCatalogue);
  const byId = new Map<string, Decision>();
  for (const decision of legacyDiagnosisReviewDecisions) {
    for (const id of decision.ids) {
      if (byId.has(id)) throw new Error(`Duplicate review decision for legacy diagnosis ID ${id}`);
      byId.set(id, decision);
    }
  }
  const seedByCode = new Map<string, CatalogueRow[]>();
  for (const row of args.seedCatalogue) {
    const code = row.icdCode.trim().toUpperCase();
    seedByCode.set(code, [...(seedByCode.get(code) ?? []), row]);
  }

  const missing = args.audit.entries.filter(entry => entry.classification === 'not_found_in_veridian');
  const rows = missing.map(entry => {
    const decision = entry.legacyDiagnosisId ? byId.get(entry.legacyDiagnosisId) : undefined;
    const proposedCodes = decision?.proposedIcd10Codes ?? [];
    const codeChecks = proposedCodes.map(code => ({
      code,
      whoDescription: who.get(code) ?? null,
      whoCodeVerified: who.has(code),
      seedMatches: seedByCode.get(code) ?? [],
      alreadyInSeedCatalogue: seedByCode.has(code),\n      runtimeCataloguePresence: 'unknown' as const,
    }));
    const unverifiedCodes = codeChecks.filter(item => !item.whoCodeVerified);
    const decisionStatus = !decision
      ? 'needs_clinical_clarification'
      : decision.classification === 'candidate_diagnosis'
        ? unverifiedCodes.length
          ? 'needs_code_verification'
          : codeChecks.some(item => item.alreadyInSeedCatalogue)
            ? 'seed_code_present_runtime_reconciliation_required'
            : 'candidate_add_after_clinical_approval'
        : decision.classification;
    return {
      legacyDiagnosisId: entry.legacyDiagnosisId,
      originalLegacyName: entry.legacyName,
      originalLegacyIcdCode: entry.legacyIcdCode,
      attendanceDiagnosisUsageCount: entry.attendanceDiagnosisUsageCount,
      primaryAttendanceUsageCount: entry.primaryAttendanceUsageCount,
      usedInAttendance: entry.attendanceDiagnosisUsageCount > 0 || entry.primaryAttendanceUsageCount > 0,
      classification: decision?.classification ?? 'needs_clinical_clarification',
      proposedStandardMedicalName: decision?.standardName ?? null,
      proposedIcd10Codes: codeChecks,
      decisionStatus,
      reviewNotes: decision?.notes ?? 'No reviewed decision exists for this source ID; manual clinical review is required.',
      approvedForCatalogueInsert: false,
      approvedForHistoricalMapping: false,
    };
  });

  const seedCount = args.seedCatalogue.length;
  const runtimeCount = Number(args.audit.summary.targetDiagnosisCount ?? 0);
  const countDifference = runtimeCount - seedCount;
  return {
    generatedAt: new Date().toISOString(),
    sourceAuditGeneratedAt: args.audit.generatedAt ?? null,
    runKey: args.audit.summary.runKey ?? null,
    status: 'review_only_no_catalogue_or_database_writes',
    summary: {
      sourceNotFoundRows: missing.length,
      reviewedRows: rows.filter(row => row.classification !== 'needs_clinical_clarification' || row.reviewNotes !== 'No reviewed decision exists for this source ID; manual clinical review is required.').length,
      candidateDiagnosisRows: rows.filter(row => row.classification === 'candidate_diagnosis').length,
      nonDiagnosisRows: rows.filter(row => row.classification === 'not_diagnosis').length,
      clarificationRows: rows.filter(row => row.classification === 'needs_clinical_clarification').length,
      candidateCodesNotInWhoCatalogue: rows.flatMap(row => row.proposedIcd10Codes).filter(code => !code.whoCodeVerified).length,
      uniqueProposedIcd10Codes: new Set(rows.flatMap(row => row.proposedIcd10Codes.map(code => code.code))).size,
      rowsWithCodeAlreadyInSeed: rows.filter(row => row.proposedIcd10Codes.some(code => code.alreadyInSeedCatalogue)).length,
      uniqueProposedCodesAlreadyInSeed: [...new Set(rows.flatMap(row => row.proposedIcd10Codes.filter(code => code.alreadyInSeedCatalogue).map(code => code.code)))].length,
      uniqueProposedCodesAbsentFromSeed: [...new Set(rows.flatMap(row => row.proposedIcd10Codes.filter(code => !code.alreadyInSeedCatalogue).map(code => code.code)))].length,
      seedCatalogueRows: seedCount,
      runtimeTargetDiagnosisCountAtAudit: runtimeCount || null,
      runtimeVsSeedDifference: runtimeCount ? countDifference : null,
      runtimeCountReconciliation: runtimeCount === seedCount
        ? 'counts_match'
        : runtimeCount
          ? 'unreconciled_runtime_database_has_different_count_than_seed_file'
          : 'runtime_count_not_available',
    },
    rows,
    safety: {
      note: 'This is a review proposal only. It does not modify diagnoses.json, the database, migration mappings, or attendance diagnoses.',
      codeAuthority: 'WHO ICD-10 reference bundled at backend/src/data/whoIcd10.json. Presence in that list verifies code existence/description only, not clinical suitability for this patient/source label.',
      sourceCodesTrusted: false,
      clinicalApprovalRequired: true,
      databaseWritesPerformed: false,
    },
  };
}

async function main() {
  const input = arg('input');
  if (!input) throw new Error('Supply --input=<path to the full legacy-diagnosis-catalogue-audit JSON>.');
  const inputPath = path.resolve(process.cwd(), input);
  const audit = JSON.parse(await readFile(inputPath, 'utf8'));
  const [seedCatalogue, whoCatalogue] = await Promise.all([
    readFile(path.join(backendRoot, 'src/data/diagnoses.json'), 'utf8').then(value => JSON.parse(value) as CatalogueRow[]),
    readFile(path.join(backendRoot, 'src/data/whoIcd10.json'), 'utf8').then(value => JSON.parse(value) as [string, string][]),
  ]);
  const report = buildLegacyDiagnosisCatalogueReview({ audit, seedCatalogue, whoCatalogue });
  const outDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, `legacy-diagnosis-catalogue-review-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  await writeFile(outFile, JSON.stringify(report, null, 2), 'utf8');
  console.log('HospitalBooks diagnosis catalogue clinical review (READ ONLY)');
  console.log(JSON.stringify({ output: outFile, ...report.summary, status: report.status }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
