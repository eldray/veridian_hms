import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';
const SOURCE_SERVICE_ID = 650;
const SOURCE_CODE = 'HINVES45';
const TARGET_CODE = 'LOCAL-CARDIAC-PROFILE';
const REVIEW_NOTE = [
  'CLINICAL REVIEW (2026-12): Map the legacy CARDIAC PROFILE service to the facility-defined Cardiac Profile panel.',
  'Supported historical components: CK-MB -> CK-MB; CK-NAC -> total CK; LDH -> LDH.',
  'CAR INFARC RISK is deliberately excluded because its meaning is unconfirmed. HBA1c had no historical result and is not part of this profile.',
  'Historical result rows have no recorded units or reference ranges. Keep this mapping in review; preserve all raw values and do not convert or infer units/ranges.',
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

  if (!mapping) throw new Error('Legacy mapping 650 not found. No changes made.');
  if (mapping.sourceCode !== SOURCE_CODE) throw new Error(`Source code mismatch: expected ${SOURCE_CODE}, found ${mapping.sourceCode}. No changes made.`);
  if (!target || target.serviceType !== 'lab_test' || !target.labTestTemplateId) {
    throw new Error(`Target ${TARGET_CODE} is not seeded as a lab service. Run seed:core first. No changes made.`);
  }

  const nextNotes = mapping.mappingNotes?.includes(REVIEW_NOTE)
    ? mapping.mappingNotes
    : [mapping.mappingNotes, REVIEW_NOTE].filter(Boolean).join('\n\n');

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

  console.log('LEGACY CARDIAC PROFILE MAPPING UPDATED');
  console.log(JSON.stringify({
    sourceServiceId: updated.sourceServiceId,
    sourceCode: updated.sourceCode,
    targetCode: target.code,
    targetName: target.name,
    mappingStatus: updated.mappingStatus,
    historicalResultsChanged: false,
    catalogueOperationalRecordsChanged: false,
  }, null, 2));
}

main().catch(error => {
  console.error('Unable to apply legacy cardiac profile mapping:', error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
