import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';

const DECISIONS = [
  {
    sourceServiceId: 614,
    sourceCode: 'HINVES09',
    targetCode: 'INVE63D',
    note: 'FACILITY-CONFIRMED MAPPING (2026-12): Hepatitis B Screening maps to standalone Hepatitis B Surface Antigen (HBsAg). The legacy template label URIC ACID is erroneous; its reactive/non-reactive options are the HBsAg screening outcomes. Preserve every original historical result value; do not reinterpret them as uric acid or infer other HBV markers.',
  },
  {
    sourceServiceId: 698,
    sourceCode: 'INVE09D',
    targetCode: 'INVE09D',
    note: 'CLINICAL DECISION (2026-12): Retain the existing Malaria Parasite Test mapping. Preserve original microscopy result values; do not infer species, density, stages or gametocytes.',
  },
  {
    sourceServiceId: 730,
    sourceCode: 'INVE52D',
    targetCode: 'INVE52D',
    note: 'CLINICAL DECISION (2026-12): Retain automated FBC mapping. Preserve the 14 historical parameters; leave target-only parameters blank and do not treat legacy option rows as reference ranges.',
  },
  {
    sourceServiceId: 740,
    sourceCode: 'INVE99D',
    targetCode: 'INVE99D',
    note: 'CLINICAL DECISION (2026-12): Retain Routine Urinalysis mapping. Preserve each historical component and value, including T. vaginalis, S. H. ova and Others; do not merge distinct findings.',
  },
  {
    sourceServiceId: 1430,
    sourceCode: 'INVE62D',
    targetCode: 'INVE621D',
    note: 'FACILITY-CONFIRMED MAPPING (2026-12): Legacy H. pylori blood test maps to Helicobacter Pylori Blood Antigen (INVE621D), not the stool-antigen investigation. Preserve archived positive/non-reactive text; no historical result rows are rewritten.',
  },
  {
    sourceServiceId: 1539,
    sourceCode: 'HSCAN007',
    targetCode: 'INVE52D',
    note: 'FACILITY-DIRECTED MAPPING (2026-12): Legacy service description identifies this as FBC. Map to the existing automated Full Blood Count (INVE52D). The incorrectly attached abdominal/urological scan template is retained as source evidence and is not imported as FBC components. This service has no archived result rows.',
  },
  {
    sourceServiceId: 1535,
    sourceCode: 'HSCAN003',
    targetCode: 'INVE19D',
    note: 'FACILITY-DIRECTED MAPPING (2026-12): Legacy service description identifies this as Blood Film for Malaria Parasites (BF for MPS). Map to Blood Parasites (INVE19D). The incorrectly attached abdominal scan template is retained as source evidence and is not imported as malaria components. This service has no archived result rows.',
  },
] as const;

async function main() {
  const prepared = await Promise.all(DECISIONS.map(async decision => {
    const [mapping, target] = await Promise.all([
      prisma.legacyServiceMapping.findUnique({
        where: {
          sourceSystem_sourceDatabase_sourceServiceId: {
            sourceSystem: SOURCE_SYSTEM,
            sourceDatabase: SOURCE_DATABASE,
            sourceServiceId: decision.sourceServiceId,
          },
        },
      }),
      prisma.serviceCatalog.findUnique({
        where: { code: decision.targetCode },
        select: { id: true, code: true, name: true, serviceType: true, isActive: true, labTestTemplateId: true },
      }),
    ]);

    if (!mapping) throw new Error(`Legacy mapping ${decision.sourceServiceId} not found. No records changed.`);
    if (mapping.sourceCode !== decision.sourceCode) {
      throw new Error(`Source-code mismatch for ${decision.sourceServiceId}: expected ${decision.sourceCode}, found ${mapping.sourceCode}. No records changed.`);
    }
    if (!target || !target.isActive || target.serviceType !== 'lab_test' || !target.labTestTemplateId) {
      throw new Error(`Target ${decision.targetCode} is not an active seeded lab investigation. No records changed.`);
    }
    if (!['mapped', 'review', 'unmapped'].includes(mapping.mappingStatus)) {
      throw new Error(`Unexpected mapping status ${mapping.mappingStatus} for service ${decision.sourceServiceId}. No records changed.`);
    }

    const note = `${decision.note} Approved target: ${target.code} — ${target.name}.`;
    const previousNotes = mapping.mappingNotes ?? '';
    const mappingNotes = previousNotes.includes(decision.note)
      ? previousNotes
      : [previousNotes, note].filter(Boolean).join('\\n\\n');

    return { decision, mapping, target, mappingNotes };
  }));

  const results = await prisma.$transaction(prepared.map(({ mapping, target, mappingNotes }) =>
    prisma.legacyServiceMapping.update({
      where: { id: mapping.id },
      data: {
        targetServiceCatalogId: target.id,
        mappingStatus: 'mapped',
        mappingNotes,
        reviewedBy: 'facility-approved-clinical-mapping',
        reviewedAt: new Date(),
      },
      select: {
        sourceServiceId: true,
        sourceCode: true,
        targetServiceCatalogId: true,
        mappingStatus: true,
      },
    }),
  ));

  for (let i = 0; i < results.length; i++) {
    if (results[i].targetServiceCatalogId !== prepared[i].target.id || results[i].mappingStatus !== 'mapped') {
      throw new Error(`Post-update verification failed for service ${results[i].sourceServiceId}.`);
    }
  }

  console.log('APPROVED LEGACY CLINICAL MAPPINGS APPLIED');
  console.log(JSON.stringify({
    mappings: results.map((result, index) => ({
      legacyServiceId: result.sourceServiceId,
      legacyCode: result.sourceCode,
      targetCode: prepared[index].target.code,
      targetName: prepared[index].target.name,
      status: result.mappingStatus,
    })),
    deliberatelyStillUnderReview: [
      { legacyServiceId: 630, legacyCode: 'HINVES25', reason: 'Separate H. pylori stool investigation; legacy template is labelled STOOL OCCULT BLOOD.' },
      { legacyServiceId: 728, legacyCode: 'INVE38E', reason: 'Legacy Paratyphi O/H markers are not interchangeable with target Typhi O/H and Paratyphi AH/BH markers.' },
    ],
    historicalResultsChanged: false,
    legacyArchiveChanged: false,
    catalogueChanged: false,
    operationalHmsRecordsChanged: false,
  }, null, 2));
}

main()
  .catch(error => {
    console.error('Unable to apply approved legacy clinical mappings:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
