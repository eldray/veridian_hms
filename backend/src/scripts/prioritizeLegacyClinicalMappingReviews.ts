import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

type AnyRecord = Record<string, any>;
const EXCLUDED_REVIEWED_IDS = new Set([630, 698, 730, 728, 740, 1430, 614, 1539, 1535, 608, 640]);

// Explicit evidence-based triage only. These labels do not change legacy mapping status.
const MANUAL_TRIAGE: Record<number, { category: string; rationale: string }> = {
  1474: { category: 'billing_top_up_or_consumable', rationale: 'Medication top-up billing line; preserve separately from medication catalogue and dispensing.' },
  605: { category: 'clinical_investigation_review', rationale: 'Retroscreen test; exact marker and specimen remain unconfirmed.' },
  5710: { category: 'billing_only_facility_charge', rationale: 'Normal accommodation billing service.' },
  5706: { category: 'clinical_investigation_review', rationale: 'Obstetric ultrasound subtype not established.' },
  687: { category: 'clinical_investigation_review', rationale: 'Generic obstetric ultrasound; no confirmed generic catalogue equivalent.' },
  5646: { category: 'billing_top_up_or_consumable', rationale: 'Wound-dressing top-up billing reference.' },
  925: { category: 'billing_only_facility_charge', rationale: 'Theatre facility fee, not a surgical procedure.' },
  5783: { category: 'billing_top_up_or_consumable', rationale: 'Retroscreen top-up billing reference.' },
  1510: { category: 'billing_only_clinical_service_charge', rationale: 'Daily doctor review charge; workflow/catalogue equivalent needs separate review.' },
  5707: { category: 'clinical_investigation_review', rationale: 'Obstetric ultrasound subtype and distinction from Obstetric 1 not established.' },
  928: { category: 'billing_only_facility_charge', rationale: 'VIP ward accommodation billing service.' },
  5439: { category: 'billing_top_up_or_consumable', rationale: 'Absorbent plaster consumable charge.' },
  684: { category: 'clinical_investigation_review', rationale: 'Combined abdomen/pelvis scan; do not assume equivalence to either separate examination.' },
  5712: { category: 'billing_only_facility_charge', rationale: 'VVIP accommodation billing service.' },
  920: { category: 'billing_top_up_or_consumable', rationale: 'Vaginal speculum instrument/consumable-related charge; billing meaning needs confirmation.' },
  5711: { category: 'billing_only_facility_charge', rationale: 'VIP accommodation billing service.' },
  1681: { category: 'billing_top_up_or_consumable', rationale: 'Obstetric ultrasound top-up billing reference.' },
  640: { category: 'clinical_investigation_review', rationale: 'Reviewed and mapped to INVE09D Malaria Parasite Test; preserve original blood-film comments without structured conversion.' },
  5794: { category: 'clinical_investigation_review', rationale: 'Threshold value difference template; clinical meaning unestablished.' },
  1734: { category: 'billing_top_up_or_consumable', rationale: 'Routine urine examination top-up; keep separate from base billing line.' },
  5380: { category: 'billing_top_up_or_consumable', rationale: 'Result template explicitly says TOP-UP OBSTETRIC SCAN.' },
  900: { category: 'billing_only_facility_charge', rationale: 'Admissions administration and sanitation charge, not an investigation.' },
  1609: { category: 'billing_top_up_or_consumable', rationale: 'Result template explicitly says TOP-UP LIVER FUNCTION TEST.' },
  5147: { category: 'billing_top_up_or_consumable', rationale: 'Result template explicitly says TOP-UP GAUZE ROLL.' },
  1742: { category: 'billing_top_up_or_consumable', rationale: 'Result template explicitly says TOP-UP LIPID PROFILE.' },
  1859: { category: 'billing_top_up_or_consumable', rationale: 'IsTopUp=1 and result template explicitly says TOP-UP DETENTION; not a second detention procedure.' },
  5010: { category: 'billing_top_up_or_consumable', rationale: 'Result template explicitly says TOP-UP CYTOTEC TABLET; keep separate from medication dispensing.' },
  1952: { category: 'billing_top_up_or_consumable', rationale: 'Result template explicitly says TOP-UP delivery procedure; preserve as a billing reference.' },
  5715: { category: 'billing_top_up_or_consumable', rationale: 'Maternal health record book is a patient record-book/consumable charge.' },
  650: { category: 'clinical_investigation_review', rationale: 'Cardiac profile is a genuine multi-marker laboratory panel, but its mixed components require clinical review before mapping.' },
  608: { category: 'clinical_investigation_review', rationale: 'Reviewed and mapped to INVE60D Haemoglobin Estimation based on administrator-confirmed historical use; preserve original MCH label and recorded values.' },
  644: { category: 'clinical_investigation_review', rationale: 'Electrolyte panel has four measured components (sodium, potassium, chloride and calcium); compare exact target coverage before mapping.' },
};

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
    const manualTriage = MANUAL_TRIAGE[id] ?? null;
    const triageCategory = manualTriage?.category
      ?? (service.classificationReason ? 'billing_or_non_lab_service' : 'unclassified_requires_manual_triage');
    return [{
      triageCategory,
      triageRationale: manualTriage?.rationale ?? service.classificationReason ?? 'No explicit evidence-based category assigned; inspect source service definition and billing context.',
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
  }).sort((a, b) => {
    const categoryOrder: Record<string, number> = {
      clinical_investigation_review: 0,
      unclassified_requires_manual_triage: 1,
      billing_or_non_lab_service: 2,
      billing_only_clinical_service_charge: 3,
      billing_only_facility_charge: 4,
      billing_top_up_or_consumable: 5,
    };
    return (categoryOrder[a.triageCategory] ?? 1) - (categoryOrder[b.triageCategory] ?? 1)
      || b.riskScore - a.riskScore
      || b.transactionCount - a.transactionCount
      || a.legacyServiceId - b.legacyServiceId;
  });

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
    triageCategoryCounts: queue.reduce((counts: Record<string, number>, item) => {
      counts[item.triageCategory] = (counts[item.triageCategory] ?? 0) + 1;
      return counts;
    }, {}),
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
    triageCategoryCounts: summary.triageCategoryCounts,
    totalHistoricalTransactions: summary.totalHistoricalTransactions,
    top20: queue.slice(0, 20).map(item => ({
      triageCategory: item.triageCategory,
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
