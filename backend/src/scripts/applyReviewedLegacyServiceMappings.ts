import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';

type Decision = {
  sourceServiceId: number;
  sourceCode: string;
  sourceDescription: string;
  targetServiceCatalogId?: string;
  targetCode: string;
  targetName: string;
  targetCategory: string;
  targetType: string;
  mappingNotes: string;
  ageRouting?: { strategy: string; rules: Array<{ condition: string; targetCode: string }> };
};

// Procedure/scan catalogue codes lost their PROC-/SCAN- prefix in the catalogue seed; decisions may use either form.
const normalizeCode = (code: string) => String(code || '').replace(/^(PROC|SCAN)-/i, '').toUpperCase();

async function main() {
  const raw = await readFile(resolve(process.cwd(), 'src/scripts/legacyServiceMappingDecisions.json'), 'utf8');
  const decisions = JSON.parse(raw) as Decision[];
  const apply = process.argv.includes('--apply');
  const validated: Array<{ decision: Decision; target: {
    id: string; code: string; name: string; serviceCategory: string; serviceType: string; isActive: boolean;
  } }> = [];
  const notesFor = (decision: Decision) => [
    decision.mappingNotes,
    decision.ageRouting ? `AGE_ROUTING_JSON=${JSON.stringify(decision.ageRouting)}` : null,
  ].filter(Boolean).join('\n\n');

  for (const decision of decisions) {
    const target = decision.targetServiceCatalogId
      ? await prisma.serviceCatalog.findUnique({
          where: { id: decision.targetServiceCatalogId },
          select: { id: true, code: true, name: true, serviceCategory: true, serviceType: true, isActive: true },
        })
      : await prisma.serviceCatalog.findFirst({
          where: { code: { in: [decision.targetCode, normalizeCode(decision.targetCode)] } },
          select: { id: true, code: true, name: true, serviceCategory: true, serviceType: true, isActive: true },
        });

    if (decision.ageRouting) {
      for (const rule of decision.ageRouting.rules) {
        const routedTarget = await prisma.serviceCatalog.findUnique({
          where: { code: rule.targetCode },
          select: { code: true, name: true, serviceCategory: true, serviceType: true, isActive: true },
        });
        if (!routedTarget || !routedTarget.isActive || routedTarget.serviceType !== decision.targetType ||
            routedTarget.serviceCategory !== decision.targetCategory) {
          throw new Error(`Age-routing target validation failed for legacy service ${decision.sourceServiceId}: ${rule.targetCode} is missing, inactive or has the wrong catalogue type/category; no changes applied.`);
        }
      }
    }

    if (!target || target.isActive !== true || normalizeCode(target.code) !== normalizeCode(decision.targetCode) ||
        target.name !== decision.targetName || target.serviceCategory !== decision.targetCategory ||
        target.serviceType !== decision.targetType) {
      throw new Error(`Target validation failed for legacy service ${decision.sourceServiceId} (${decision.sourceCode}); ` +
        `expected ${decision.targetCode} "${decision.targetName}" ${decision.targetCategory}/${decision.targetType} but found ` +
        (target ? `${target.code} "${target.name}" ${target.serviceCategory}/${target.serviceType} active=${target.isActive}` : 'nothing') +
        '; no changes applied.');
    }

    const existing = await prisma.legacyServiceMapping.findUnique({
      where: { sourceSystem_sourceDatabase_sourceServiceId: {
        sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, sourceServiceId: decision.sourceServiceId,
      } },
      select: { mappingStatus: true, targetServiceCatalogId: true },
    });

    if (existing?.mappingStatus === 'mapped' && existing.targetServiceCatalogId !== target.id) {
      throw new Error(`Legacy service ${decision.sourceServiceId} is already mapped to a different target; refusing to overwrite.`);
    }

    validated.push({ decision, target });
    console.log(`${apply ? 'APPLY' : 'DRY RUN'}: ${decision.sourceServiceId} ${decision.sourceCode} -> ${target.code} ${target.name}`);
  }

  if (!apply) {
    console.log(`Dry run complete: ${validated.length} decision(s) validated. No database changes made. Re-run with --apply to save these reviewed mappings.`);
    return;
  }

  await prisma.$transaction(validated.map(({ decision, target }) => prisma.legacyServiceMapping.upsert({
    where: { sourceSystem_sourceDatabase_sourceServiceId: {
      sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, sourceServiceId: decision.sourceServiceId,
    } },
    create: {
      sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE,
      sourceServiceId: decision.sourceServiceId, sourceCode: decision.sourceCode,
      sourceDescription: decision.sourceDescription, targetServiceCatalogId: target.id,
      mappingStatus: 'mapped', mappingNotes: notesFor(decision),
      reviewedBy: 'legacy-service-preservation', reviewedAt: new Date(),
    },
    update: {
      sourceCode: decision.sourceCode, sourceDescription: decision.sourceDescription,
      targetServiceCatalogId: target.id, mappingStatus: 'mapped',
      mappingNotes: notesFor(decision), reviewedBy: 'legacy-service-preservation', reviewedAt: new Date(),
    },
  })));

  console.log(`Saved ${validated.length} reviewed mapping(s). No ServiceCatalog or operational HMS records were created or changed.`);
}

main().catch(error => {
  console.error('Legacy mapping decision run failed:', error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
