import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';

type Decision = {
  sourceServiceId: number;
  sourceCode: string;
  sourceDescription: string;
  targetServiceCatalogId: string;
  targetCode: string;
  targetName: string;
  mappingNotes: string;
};

const decisions: Decision[] = [
  {
    sourceServiceId: 740,
    sourceCode: 'INVE99D',
    sourceDescription: 'ROUTINE URINE EXAMINATION',
    targetServiceCatalogId: 'cmxchp83z07jtu87k9b1s6j0u',
    targetCode: 'INVE99D',
    targetName: 'Urinalysis (Routine)',
    mappingNotes: 'Evidence-reviewed: 2,660 historical transactions. Legacy result template contains routine urinalysis parameters including appearance, bacteria, bilirubin, blood, casts, colour, crystals, epithelial cells, glucose and ketones. Exact active diagnostics/lab_test catalogue match INVE99D. Do not confuse with urine dipstick supply, urine bag, urine sugar alone or 24-hour urine protein.',
  },
];

async function main() {
  const apply = process.argv.includes('--apply');
  let ready = 0;

  for (const decision of decisions) {
    const target = await prisma.serviceCatalog.findUnique({
      where: { id: decision.targetServiceCatalogId },
      select: { id: true, code: true, name: true, serviceCategory: true, serviceType: true, isActive: true },
    });

    if (
      !target ||
      target.isActive !== true ||
      target.code !== decision.targetCode ||
      target.name !== decision.targetName ||
      target.serviceCategory !== 'diagnostics' ||
      target.serviceType !== 'lab_test'
    ) {
      throw new Error(`Target validation failed for legacy service ${decision.sourceServiceId}; no changes applied.`);
    }

    const existing = await prisma.legacyServiceMapping.findUnique({
      where: {
        sourceSystem_sourceDatabase_sourceServiceId: {
          sourceSystem: SOURCE_SYSTEM,
          sourceDatabase: SOURCE_DATABASE,
          sourceServiceId: decision.sourceServiceId,
        },
      },
      select: { mappingStatus: true, targetServiceCatalogId: true },
    });

    if (existing?.mappingStatus === 'mapped' && existing.targetServiceCatalogId !== decision.targetServiceCatalogId) {
      throw new Error(`Legacy service ${decision.sourceServiceId} is already mapped to a different target; refusing to overwrite.`);
    }

    ready += 1;
    console.log(`${apply ? 'APPLY' : 'DRY RUN'}: ${decision.sourceServiceId} ${decision.sourceCode} -> ${target.code} ${target.name}`);
  }

  if (!apply) {
    console.log(`Dry run complete: ${ready} decision(s) validated. No database changes made. Re-run with --apply to save these reviewed mappings.`);
    return;
  }

  await prisma.$transaction(
    decisions.map(decision =>
      prisma.legacyServiceMapping.upsert({
        where: {
          sourceSystem_sourceDatabase_sourceServiceId: {
            sourceSystem: SOURCE_SYSTEM,
            sourceDatabase: SOURCE_DATABASE,
            sourceServiceId: decision.sourceServiceId,
          },
        },
        create: {
          sourceSystem: SOURCE_SYSTEM,
          sourceDatabase: SOURCE_DATABASE,
          sourceServiceId: decision.sourceServiceId,
          sourceCode: decision.sourceCode,
          sourceDescription: decision.sourceDescription,
          targetServiceCatalogId: decision.targetServiceCatalogId,
          mappingStatus: 'mapped',
          mappingNotes: decision.mappingNotes,
          reviewedBy: 'legacy-service-preservation',
          reviewedAt: new Date(),
        },
        update: {
          sourceCode: decision.sourceCode,
          sourceDescription: decision.sourceDescription,
          targetServiceCatalogId: decision.targetServiceCatalogId,
          mappingStatus: 'mapped',
          mappingNotes: decision.mappingNotes,
          reviewedBy: 'legacy-service-preservation',
          reviewedAt: new Date(),
        },
      }),
    ),
  );

  console.log(`Saved ${ready} reviewed mapping(s). No ServiceCatalog or operational HMS records were created or changed.`);
}

main().catch(error => {
  console.error('Legacy mapping decision run failed:', error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
