import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';

const decisions = [
  {
    sourceServiceId: 608,
    sourceCode: 'HINVES03',
    sourceDescription: 'MCH',
    targetCode: 'INVE60D',
    rationale: 'ADMINISTRATOR-APPROVED LEGACY MAPPING (2026-12): This legacy MCH service was mainly used by staff to enter haemoglobin results. Map the service to the active Haemoglobin Estimation catalogue entry. Preserve the original legacy service identity, template and historical result values (23.0, 37.4, 72.3); do not reinterpret or convert historical values.',
  },
  {
    sourceServiceId: 640,
    sourceCode: 'HINVES35',
    sourceDescription: 'BLOOD FILM COMMENT',
    targetCode: 'INVE09D',
    rationale: 'ADMINISTRATOR-APPROVED LEGACY MAPPING (2026-12): Historical results are predominantly malaria blood-film findings, including NO MPS SEEN and parasite-density comments. Map to the active Malaria Parasite Test catalogue entry. Preserve the original blood-film comment text and legacy identity; do not convert microscopy comments into structured parasite fields or malaria card results.',
  },
] as const;

async function main() {
  const prepared = await Promise.all(decisions.map(async decision => {
    const [mapping, target] = await Promise.all([
      prisma.legacyServiceMapping.findUnique({
        where: { sourceSystem_sourceDatabase_sourceServiceId: {
          sourceSystem: SOURCE_SYSTEM,
          sourceDatabase: SOURCE_DATABASE,
          sourceServiceId: decision.sourceServiceId,
        } },
      }),
      prisma.serviceCatalog.findUnique({
        where: { code: decision.targetCode },
        select: { id: true, code: true, name: true, serviceType: true, isActive: true },
      }),
    ]));

    if (!mapping) throw new Error(`Legacy mapping ${decision.sourceServiceId} (${decision.sourceCode}) does not exist. No changes made.`);
    if (mapping.sourceCode !== decision.sourceCode) {
      throw new Error(`Source-code mismatch for ${decision.sourceServiceId}: found ${mapping.sourceCode}. No changes made.`);
    }
    if (!target || !target.isActive || target.serviceType !== 'lab_test') {
      throw new Error(`Target ${decision.targetCode} is missing, inactive or not a lab test. No changes made.`);
    }
    if (mapping.mappingStatus === 'mapped' && mapping.targetServiceCatalogId !== target.id) {
      throw new Error(`Legacy service ${decision.sourceServiceId} is already mapped to another target. No changes made.`);
    }
    if (!['mapped', 'review', 'unmapped'].includes(mapping.mappingStatus)) {
      throw new Error(`Unexpected mapping status ${mapping.mappingStatus} for ${decision.sourceServiceId}. No changes made.`);
    }

    const note = `${decision.rationale} Target confirmed: ${target.code} — ${target.name}.`;
    const previousNotes = mapping.mappingNotes ?? '';
    const mappingNotes = previousNotes.includes(decision.rationale)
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
        reviewedBy: 'administrator-approved-legacy-mapping',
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
      throw new Error(`Post-write verification failed for legacy service ${results[i].sourceServiceId}.`);
    }
  }

  console.log('LEGACY MCH AND BLOOD FILM MAPPINGS APPLIED');
  console.log(JSON.stringify({
    mappingsApplied: results.map((result, index) => ({
      legacyServiceId: result.sourceServiceId,
      legacyCode: result.sourceCode,
      targetCode: prepared[index].target.code,
      targetName: prepared[index].target.name,
      mappingStatus: result.mappingStatus,
    })),
    historicalResultsChanged: false,
    legacyServiceDefinitionsChanged: false,
    serviceCatalogueChanged: false,
    operationalHmsRecordsChanged: false,
  }, null, 2));
}

main()
  .catch(error => {
    console.error('Unable to apply approved legacy mappings:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
