import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

type AnyRecord = Record<string, any>;
const EXCLUDED_REVIEWED_IDS = new Set([630, 698, 730, 728, 740, 1430, 614, 1539, 1535]);

function record(value: unknown): AnyRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as AnyRecord : {};
}

async function main() {
  const inputPath = resolve(process.cwd(), process.argv[2] ?? 'tmp/legacy-clinical-template-mapping-review.json');
  const outputPath = resolve(process.cwd(), process.argv[3] ?? 'tmp/legacy-clinical-mapping-priority-queue.json');
  const report = JSON.parse(await readFile(inputPath, 'utf8')) as AnyRecord;
  if (!Array.isArray(report.services)) throw new Error('Input is not a complete clinical mapping report with a services array.');

  const queue = report.services.flatMap((raw: unknown) => {
    const service = record(raw);
    const legacy = record(service.legacyService);
    const mapping = record(legacy.mapping);
    const id = Number(legacy.id);
    if (service.assessment !== 'existing_mapping_requires_review' || EXCLUDED_REVIEWED_IDS.has(id)) return [];

    const target = record(service.currentTarget);
    const targetId = mapping.targetServiceCatalogId ?? null;
    const candidates = Array.isArray(service.candidateTargets) ? service.candidateTargets as AnyRecord[] : [];
    const targetCandidate = candidates.find(candidate => record(candidate.target).serviceCatalogId === targetId);
    const coverage = targetCandidate ? Number(targetCandidate.coveragePercent) : null;
    const unmatched = targetCandidate && Array.isArray(targetCandidate.unmatchedLegacyComponents)
      ? targetCandidate.unmatchedLegacyComponents as string[] : [];
    const flags: string[] = [];
    let riskScore = 0;

    if (!targetId || !Object.keys(target).length) {
      flags.push('missing_or_unresolved_target');
      riskScore += 60;
    }
    if (targetId && !targetCandidate) {
      flags.push('existing_target_not_in_top_five_clinical_candidates');
      riskScore += 25;
    }
    if (coverage !== null && coverage < 70) {
      flags.push('low_component_coverage');
      riskScore += 25;
    }
    if (unmatched.length) {
      flags.push('unmatched_legacy_components');
      riskScore += Math.min(20, unmatched.length * 2);
    }
    if (target.serviceType && target.serviceType !== 'lab_test') {
      flags.push('target_is_not_lab_test');
      riskScore += 35;
    }
    const specimenType = target.labTemplate?.specimenType ?? null;
    if (targetId && !specimenType) {
      flags.push('target_specimen_not_recorded');
      riskScore += 10;
    }
    if (!flags.length) flags.push('manual_verification_required_no_automatic_approval');

    const transactionCount = Number(legacy.transactionCount ?? 0);
    return [{
      legacyServiceId: id,
      sourceCode: legacy.code ?? null,
      sourceDescription: legacy.description ?? null,
      transactionCount,
      mappingStatus: mapping.status ?? null,
      targetServiceCatalogId: targetId,
      targetCode: target.code ?? null,
      targetName: target.name ?? null,
      targetSpecimenType: specimenType,
      legacyComponentCount: Number(legacy.componentCount ?? 0),
      targetCandidateCoveragePercent: coverage,
      unmatchedLegacyComponents: unmatched,
      riskScore,
      priorityBand: riskScore >= 50 ? 'high' : riskScore >= 25 ? 'elevated' : 'standard',
      reviewFlags: flags,
      mappingNotes: mapping.notes ?? null,
      topClinicalCandidates: candidates.slice(0, 3).map(candidate => ({
        target: candidate.target,
        score: candidate.score,
        coveragePercent: candidate.coveragePercent,
        unmatchedLegacyComponents: candidate.unmatchedLegacyComponents,
      })),
    }];
  }).sort((a, b) => b.riskScore - a.riskScore
    || b.transactionCount - a.transactionCount
    || a.legacyServiceId - b.legacyServiceId);

  const summary = {
    generatedAt: new Date().toISOString(),
    sourceReport: inputPath,
    readOnly: true,
    excludedPreviouslyReviewedServiceIds: [...EXCLUDED_REVIEWED_IDS],
    existingMappingsAwaitingReview: queue.length,
    priorityBands: {
      high: queue.filter(item => item.priorityBand === 'high').length,
      elevated: queue.filter(item => item.priorityBand === 'elevated').length,
      standard: queue.filter(item => item.priorityBand === 'standard').length,
    },
    totalHistoricalTransactions: queue.reduce((sum, item) => sum + item.transactionCount, 0),
    ranking: 'Risk flags first, then historical transaction count descending. Risk score is a triage aid only, not a clinical approval score.',
    queue,
  };

  await mkdir(resolve(outputPath, '..'), { recursive: true });
  await writeFile(outputPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log('LEGACY CLINICAL MAPPING PRIORITY QUEUE (READ ONLY)');
  console.log(JSON.stringify({
    outputPath,
    existingMappingsAwaitingReview: queue.length,
    priorityBands: summary.priorityBands,
    totalHistoricalTransactions: summary.totalHistoricalTransactions,
    top20: queue.slice(0, 20).map(item => ({
      id: item.legacyServiceId,
      code: item.sourceCode,
      service: item.sourceDescription,
      transactions: item.transactionCount,
      risk: item.priorityBand,
      flags: item.reviewFlags,
      target: item.targetCode,
      coverage: item.targetCandidateCoveragePercent,
    })),
  }, null, 2));
  console.log('No database records were changed.');
}

main().catch(error => {
  console.error('Legacy clinical mapping prioritisation failed:', error);
  process.exitCode = 1;
});
