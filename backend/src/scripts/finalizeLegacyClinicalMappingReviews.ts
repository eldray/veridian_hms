import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';

const decisions = [
  { id: 630, code: 'HINVES25', status: 'review', note: 'MANUAL REVIEW (2026-12): H. pylori stool service has 40 results using its own template labelled STOOL OCCULT BLOOD with only a generic positive option. Preserve existing target, keep in review, and do not convert these results.' },
  { id: 698, code: 'INVE09D', status: 'retain', note: 'CLINICAL REVIEW (2026-12): Retain Malaria Parasite Test mapping. Preserve the single legacy microscopy result value; do not infer separate species, density, stages or gametocytes.' },
  { id: 730, code: 'INVE52D', status: 'retain', note: 'CLINICAL REVIEW (2026-12): Retain automated FBC mapping. Only the 14 historical parameters are supported; leave target-only parameters blank. Legacy option rows are not reliable reference ranges.' },
  { id: 728, code: 'INVE38E', status: 'review', note: 'MANUAL REVIEW (2026-12): Legacy Widal fields are Paratyphi O and H; target Typhi O/H and Paratyphi AH/BH are not interchangeable. Preserve exact legacy markers; do not approve component conversion.' },
  { id: 740, code: 'INVE99D', status: 'retain', note: 'CLINICAL REVIEW (2026-12): Retain Routine Urinalysis mapping with partial coverage. Preserve T. vaginalis, S. H. ova and Others separately; investigate dot/double-dot fields as data-entry artefacts.' },
  { id: 1430, code: 'INVE62D', status: 'review', note: 'MANUAL REVIEW (2026-12): H. pylori results are genuine, but target name says Blood Antigen while specimen type is stool. Reconcile catalogue metadata before approval; preserve historical reactive/non-reactive values.' },
  { id: 614, code: 'HINVES09', status: 'review', allowMissingTarget: true, note: 'MANUAL REVIEW (2026-12): Hepatitis B Screening has reactive/non-reactive values but its owned template is labelled URIC ACID. Do not map to uric acid or assign HBsAg without exact marker confirmation.' },
  { id: 1539, code: 'HSCAN007', status: 'review', note: 'MANUAL REVIEW (2026-12): FBC service has no archived results and its linked template is labelled abdominal/urological scan. Do not approve mapping from this conflicting evidence.' },
  { id: 1535, code: 'HSCAN003', status: 'review', note: 'MANUAL REVIEW (2026-12): Blood film for malaria service has no archived results and its linked template is labelled abdominal scan. Do not approve mapping from this conflicting evidence.' },
] as const;

async function main() {
  const rows = await Promise.all(decisions.map(d => prisma.legacyServiceMapping.findUnique({
    where: { sourceSystem_sourceDatabase_sourceServiceId: {
      sourceSystem: SOURCE_SYSTEM, sourceDatabase: SOURCE_DATABASE, sourceServiceId: d.id,
    } },
  })));

  // Validate all records before the first write.
  const prepared = decisions.map((d, i) => {
    const row = rows[i];
    if (!row) throw new Error(`Mapping ${d.id} not found; nothing changed.`);
    if (row.sourceCode !== d.code) throw new Error(`Code mismatch for ${d.id}: expected ${d.code}, found ${row.sourceCode}; nothing changed.`);
    if ('allowMissingTarget' in d) {
      if (row.targetServiceCatalogId !== null) throw new Error(`Mapping ${d.id} unexpectedly has a target ID; nothing changed.`);
    } else if (!row.targetServiceCatalogId) {
      throw new Error(`Mapping ${d.id} has no target ID; nothing changed.`);
    }
    if (row.mappingStatus !== 'mapped' && row.mappingStatus !== 'review') throw new Error(`Unexpected status for ${d.id}: ${row.mappingStatus}; nothing changed.`);
    const notes = row.mappingNotes ?? '';
    return { d, row, nextNotes: notes.includes(d.note) ? notes : [notes, d.note].filter(Boolean).join('\n\n') };
  });

  const results = await prisma.$transaction(prepared.map(({ d, row, nextNotes }) =>
    prisma.legacyServiceMapping.update({
      where: { id: row.id },
      data: { mappingStatus: d.status === 'review' ? 'review' : row.mappingStatus, mappingNotes: nextNotes },
      select: { sourceServiceId: true, sourceCode: true, targetServiceCatalogId: true, mappingStatus: true, mappingNotes: true },
    }),
  ));

  results.forEach((result, i) => {
    if (result.targetServiceCatalogId !== prepared[i].row.targetServiceCatalogId) {
      throw new Error(`Target ID verification failed for service ${result.sourceServiceId}.`);
    }
    if (decisions[i].status === 'review' && result.mappingStatus !== 'review') {
      throw new Error(`Review status verification failed for service ${result.sourceServiceId}.`);
    }
  });

  console.log('LEGACY CLINICAL MAPPING REVIEW FINALIZED');
  console.log(JSON.stringify({
    recordsReviewed: results.length,
    flaggedForReview: results.filter((_, i) => decisions[i].status === 'review').map(r => r.sourceServiceId),
    retainedExistingStatus: results.filter((_, i) => decisions[i].status === 'retain').map(r => r.sourceServiceId),
    targetCatalogueIdsChanged: false,
    historicalResultsChanged: false,
    catalogueRecordsChanged: false,
    operationalRecordsChanged: false,
  }, null, 2));
}

main().catch(error => {
  console.error('Unable to finalize legacy clinical mapping review:', error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
