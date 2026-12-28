import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { assertApplyAllowed } from '../migration/hospitalbooks/targetGuard';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';

const DECISIONS = [
  {
    sourceCode: 'HINVES08',
    targetCode: 'INVE112',
    note: 'USER-CONFIRMED CLINICAL MAPPING (2026-12): Map legacy Creatinine RFT (HINVES08) to the existing Renal Function Test (INVE112). Preserve the historical urea and creatinine values as recorded. Do not invent values for target fields that have no corresponding legacy result.',
  },
  {
    sourceServiceId: 615,
    sourceCode: 'HINVES10',
    targetCode: 'INVE74D',
    note: 'USER-CONFIRMED CLINICAL MAPPING (2026-12): Map legacy LFT (HINVES10) to the existing Liver Function Tests (INVE74D). Preserve historical results exactly; do not infer missing analytes.',
  },
  {
    sourceCode: 'HINVES02',
    targetCode: 'INVE60D',
    note: 'USER-DIRECTED CLINICAL MAPPING (2026-12): Map legacy MCV service HINVES02 to Haemoglobin Estimation (INVE60D), as instructed by the facility administrator based on its historical use. Preserve the original legacy label and all recorded values; do not reinterpret or convert the values.',
  },
  {
    sourceServiceId: 644,
    sourceCode: 'HINVES39',
    targetCode: 'INVE07E',
    note: 'USER-CONFIRMED CLINICAL MAPPING (2026-12): Map legacy Electrolytes service HINVES39 to the existing Serum Electrolyte investigation INVE07E. Archived evidence contains Sodium, Potassium and Chloride result templates; preserve all raw historical values. Do not infer bicarbonate or other unrecorded analytes.',
  },
  {
    sourceCode: 'HINVES09',
    targetCode: 'INVE63D',
    note: 'USER-CONFIRMED CLINICAL MAPPING (2026-12): Map legacy Hepatitis B Screening (HINVES09, service 614) to the existing standalone Hepatitis B Surface Antigen (HBsAg) investigation (INVE63D). The archived template is incorrectly labelled URIC ACID, but its 206 recorded results are qualitative reactive/non-reactive values consistent with HBsAg screening. Preserve original historical result text; do not normalize or infer any additional HBV markers.',
  },
  {
    sourceServiceId: 733,
    sourceCode: 'INVE64D',
    targetCode: 'INVE64D',
    note: 'EVIDENCE-CONFIRMED CLINICAL MAPPING (2026-12): Map legacy Hepatitis B Virus Profile (INVE64D) to the existing Hepatitis B Profile catalogue investigation (INVE64D). Archived results contain five distinct markers: HBsAg, HBsAb, HBeAg, HBeAb and HBcAb, matching the five target profile components. Preserve original historical result text and values; do not normalize reactive/non-reactive wording or infer absent results.',
  },
] as const;

async function main() {
  const apply = process.argv.includes('--apply');
  const target = assertApplyAllowed({
    apply,
    confirmTarget: process.argv.find(arg => arg.startsWith('--confirm-target='))?.slice('--confirm-target='.length),
  });
  const sourceCodes = DECISIONS.map(item => item.sourceCode);
  const [mappings, targets] = await Promise.all([
    prisma.legacyServiceMapping.findMany({
      where: {
        sourceSystem: SOURCE_SYSTEM,
        sourceDatabase: SOURCE_DATABASE,
        sourceCode: { in: sourceCodes as unknown as string[] },
      },
    }),
    prisma.serviceCatalog.findMany({
      where: { code: { in: DECISIONS.map(item => item.targetCode) } },
      select: { id: true, code: true, name: true, serviceType: true, labTestTemplateId: true },
    }),
  ]);

  const mappingByCode = new Map<string, typeof mappings>();
  for (const mapping of mappings) {
    const list = mappingByCode.get(mapping.sourceCode ?? '') ?? [];
    list.push(mapping);
    mappingByCode.set(mapping.sourceCode ?? '', list);
  }
  const targetByCode = new Map(targets.map(target => [target.code, target]));

  const plan = DECISIONS.map(decision => {
    const matches = (mappingByCode.get(decision.sourceCode) ?? []).filter(mapping =>
      !('sourceServiceId' in decision) || mapping.sourceServiceId === decision.sourceServiceId,
    );
    if (matches.length !== 1) {
      throw new Error(`Expected exactly one legacy mapping for ${decision.sourceCode}; found ${matches.length}. No changes made.`);
    }
    const target = targetByCode.get(decision.targetCode);
    if (!target || target.serviceType !== 'lab_test' || !target.labTestTemplateId) {
      throw new Error(`Target ${decision.targetCode} is not seeded as a lab service. Run seed:core first. No changes made.`);
    }
    return { decision, mapping: matches[0], target };
  });

  const planned = plan.map(({ decision, mapping, target }) => ({
    sourceServiceId: mapping.sourceServiceId,
    sourceCode: mapping.sourceCode,
    currentTargetServiceCatalogId: mapping.targetServiceCatalogId,
    proposedTargetCode: target.code,
    proposedTargetName: target.name,
    currentMappingStatus: mapping.mappingStatus,
    proposedMappingStatus: 'review',
    note: decision.note,
  }));
  console.log(apply ? 'CONFIRMED LEGACY LAB MAPPING APPLY PLAN' : 'CONFIRMED LEGACY LAB MAPPING DRY RUN');
  console.log(JSON.stringify({ targetDatabase: target, apply, plannedMappings: planned, mappingRowsChanged: apply ? plan.length : 0, historicalResultsChanged: false, operationalRecordsChanged: false }, null, 2));
  if (!apply) {
    console.log('Dry run only. No mapping rows or operational records were changed. Re-run with --apply --confirm-target=<database> only after reviewing this exact plan.');
    return;
  }

  const results = [];
  for (const item of plan) {
    const { decision, mapping, target } = item;
    const note = decision.note;
    const nextNotes = mapping.mappingNotes?.includes(note)
      ? mapping.mappingNotes
      : [mapping.mappingNotes, note].filter(Boolean).join('\\n\\n');
    const updated = await prisma.legacyServiceMapping.update({
      where: { id: mapping.id },
      data: {
        targetServiceCatalogId: target.id,
        mappingStatus: 'review',
        mappingNotes: nextNotes,
      },
      select: { sourceServiceId: true, sourceCode: true, targetServiceCatalogId: true, mappingStatus: true },
    });
    if (updated.targetServiceCatalogId !== target.id || updated.mappingStatus !== 'review') {
      throw new Error(`Post-update verification failed for ${decision.sourceCode}.`);
    }
    results.push({
      sourceServiceId: updated.sourceServiceId,
      sourceCode: updated.sourceCode,
      targetCode: target.code,
      targetName: target.name,
      mappingStatus: updated.mappingStatus,
    });
  }

  console.log('CONFIRMED LEGACY LAB MAPPINGS UPDATED');
  console.log(JSON.stringify({
    mappings: results,
    historicalResultsChanged: false,
    operationalRecordsChanged: false,
    unmappedTargetComponentsRemainBlank: true,
  }, null, 2));
}

main().catch(error => {
  console.error('Unable to apply confirmed legacy lab mappings:', error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
