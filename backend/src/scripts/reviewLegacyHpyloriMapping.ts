import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';
const SOURCE_SERVICE_ID = 630;
const EXPECTED_SOURCE_CODE = 'HINVES25';
const EXPECTED_TARGET_CODE = 'INVE??';
const REVIEW_NOTE =
  'MANUAL REVIEW REQUIRED: legacy service 630 (HELICOBACTER PYLOR TEST - STOOL) has 40 archived result rows, all using service-owned template 319 labelled STOOL OCCULT BLOOD. The template has only a generic POSITIVE option. H. pylori result meaning is unverified. Preserve all historical service/result rows unchanged; do not convert results. This status flags the existing mapping for review and does not approve remapping or catalogue changes.';

async function main() {
  const mapping = await prisma.legacyServiceMapping.findUnique({
    where: {
      sourceSystem_sourceDatabase_sourceServiceId: {
        sourceSystem: SOURCE_SYSTEM,
        sourceDatabase: SOURCE_DATABASE,
        sourceServiceId: SOURCE_SERVICE_ID,
      },
    },
  });

  if (!mapping) {
    throw new Error('H. pylori legacy mapping 630 was not found. No changes made.');
  }
  if (mapping.sourceCode !== EXPECTED_SOURCE_CODE) {
    throw new Error(
      `Source-code guard failed: expected ${EXPECTED_SOURCE_CODE}, found ${mapping.sourceCode ?? 'null'}. No changes made.`,
    );
  }
  if (!mapping.targetServiceCatalogId) {
    throw new Error('The existing H. pylori mapping has no target catalogue ID. No changes made.');
  }
  if (mapping.mappingStatus !== 'mapped' && mapping.mappingStatus !== 'review') {
    throw new Error(
      `Unexpected mapping status "${mapping.mappingStatus}". Refusing to overwrite it.`,
    );
  }

  const notes = mapping.mappingNotes ?? '';
  const nextNotes = notes.includes('MANUAL REVIEW REQUIRED: legacy service 630')
    ? notes
    : [notes, REVIEW_NOTE].filter(Boolean).join('\n\n');

  const updated = await prisma.legacyServiceMapping.update({
    where: { id: mapping.id },
    data: {
      mappingStatus: 'review',
      mappingNotes: nextNotes,
    },
    select: {
      id: true,
      sourceServiceId: true,
      sourceCode: true,
      sourceDescription: true,
      targetServiceCatalogId: true,
      mappingStatus: true,
      mappingNotes: true,
    },
  });

  if (
    updated.mappingStatus !== 'review' ||
    updated.targetServiceCatalogId !== mapping.targetServiceCatalogId
  ) {
    throw new Error('Post-update verification failed: target mapping was not preserved.');
  }

  console.log('H. PYLORI MAPPING FLAGGED FOR MANUAL REVIEW');
  console.log(JSON.stringify({
    sourceServiceId: updated.sourceServiceId,
    sourceCode: updated.sourceCode,
    sourceDescription: updated.sourceDescription,
    targetServiceCatalogIdPreserved: updated.targetServiceCatalogId,
    mappingStatus: updated.mappingStatus,
    reviewNoteAdded: updated.mappingNotes?.includes('MANUAL REVIEW REQUIRED: legacy service 630') ?? false,
    historicalRowsChanged: false,
    catalogueChanged: false,
  }, null, 2));
}

main()
  .catch(error => {
    console.error('Unable to flag H. pylori mapping:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
