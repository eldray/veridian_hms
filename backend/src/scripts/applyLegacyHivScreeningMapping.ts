import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';
const SOURCE_SERVICE_ID = 605;
const SOURCE_CODE = 'CDC';
const TARGET_CODE = 'INVE69D';
const REVIEW_NOTE = [
  'USER-CONFIRMED CLINICAL MAPPING (2026-12): Fuo administrator confirms legacy service CDC / RETROSCREEN was used for HIV screening.',
  'Map to the existing HIV Screening investigation (INVE69D). The archived legacy template contains reactive/non-reactive options and 822 historical result rows.',
  'Preserve all historical result values exactly as archived. Do not convert reactive/positive or non-reactive/negative variants, infer confirmatory status, or create HIV diagnoses from these legacy results.',
  'Keep mappingStatus=review for final validation of specimen, result workflow and historical presentation.',
].join(' ');

async function main() {
  const [mapping, target] = await Promise.all([
    prisma.legacyServiceMapping.findUnique({
      where: {
        sourceSystem_sourceDatabase_sourceServiceId: {
          sourceSystem: SOURCE_SYSTEM,
          sourceDatabase: SOURCE_DATABASE,
          sourceServiceId: SOURCE_SERVICE_ID,
        },
      },
    }),
    prisma.serviceCatalog.findUnique({
      where: { code: TARGET_CODE },
      select: { id: true, code: true, name: true, serviceType: true, labTestTemplateId: true },
    }),
  ]);

  if (!mapping) throw new Error('Legacy mapping 605 not found. No changes made.');
  if (mapping.sourceCode !== SOURCE_CODE) {
    throw new Error(`Source code mismatch: expected ${SOURCE_CODE}, found ${mapping.sourceCode}. No changes made.`);
  }
  if (!target || target.serviceType !== 'lab_test' || !target.labTestTemplateId) {
    throw new Error(`Target ${TARGET_CODE} is not seeded as a lab service. Run seed:core first. No changes made.`);
  }

  const nextNotes = mapping.mappingNotes?.includes(REVIEW_NOTE)
    ? mapping.mappingNotes
    : [mapping.mappingNotes, REVIEW_NOTE].filter(Boolean).join('\\n\\n');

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
    throw new Error('Post-update verification failed.');
  }

  console.log('LEGACY HIV SCREENING MAPPING UPDATED');
  console.log(JSON.stringify({
    sourceServiceId: updated.sourceServiceId,
    sourceCode: updated.sourceCode,
    targetCode: target.code,
    targetName: target.name,
    mappingStatus: updated.mappingStatus,
    historicalResultRowsPreserved: 822,
    historicalResultsChanged: false,
    operationalRecordsChanged: false,
  }, null, 2));
}

main().catch(error => {
  console.error('Unable to apply legacy HIV screening mapping:', error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
