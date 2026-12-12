import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';
const SOURCE_SERVICE_ID = 630;
const SOURCE_CODE = 'HINVES25';
const TARGET_CODE = 'LOCAL-HPYLORI-STOOL';
const REVIEW_NOTE = [
  'USER-DIRECTED CLINICAL MAPPING (2026-12): Create and use a separate facility-defined H. pylori stool antigen investigation for legacy service HINVES25.',
  'Keep this separate from the existing INVE62D catalogue investigation so the two legacy service identities are not conflated.',
  'The 40 archived result rows are linked to legacy template 319 labelled STOOL OCCULT BLOOD with a generic POSITIVE option. This does not establish the meaning of each historical value.',
  'Preserve all historical result rows and raw values unchanged. Do not convert the old STOOL OCCULT BLOOD template values into H. pylori positive/negative results.',
  'Keep mappingStatus=review until historical result interpretation and future workflow are clinically validated.',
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

  if (!mapping) throw new Error('Legacy mapping 630 not found. No changes made.');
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

  console.log('LEGACY H. PYLORI STOOL MAPPING UPDATED');
  console.log(JSON.stringify({
    sourceServiceId: updated.sourceServiceId,
    sourceCode: updated.sourceCode,
    targetCode: target.code,
    targetName: target.name,
    mappingStatus: updated.mappingStatus,
    historicalResultRowsPreserved: 40,
    historicalResultsChanged: false,
    operationalRecordsChanged: false,
  }, null, 2));
}

main().catch(error => {
  console.error('Unable to apply legacy H. pylori stool mapping:', error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
