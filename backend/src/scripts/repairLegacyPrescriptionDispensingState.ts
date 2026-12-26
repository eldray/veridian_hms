import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_TABLE = 'attendance_product_requests';
const RUN_KEY = 'hospitalbooks-recopy-2026-12-17';
const EXPECTED_TOTAL = 140452;
const argValue = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const apply = process.argv.includes('--apply');

type Audit = {
  total: bigint;
  eligible: bigint;
  wrongStatus: bigint;
  missingDispenseDate: bigint;
  hasDispensedQuantity: bigint;
  hasDispensedBy: bigint;
  hasDispensingStarted: bigint;
  hasAdministeredEvidence: bigint;
  hasBatchEvidence: bigint;
  linkedDoses: bigint;
  linkedClaims: bigint;
  linkedStockTransactions: bigint;
};

async function audit(db: Prisma.TransactionClient | PrismaClient): Promise<Audit> {
  const rows = await db.$queryRaw<Audit[]>(Prisma.sql`
    WITH imported AS (
      SELECT m.id, m.status, m."dispensedAt", m."dispensedQuantity",
             m."dispensedById", m."dispensingStartedAt", m."dispensingStartedById",
             m."administeredAt", m."administeredById", m."dispensedBatchNumber",
             m."dispensedExpiryDate", m."dispensedUnitCost", m."dispensedUnitPrice"
      FROM "Medication" m
      JOIN "legacy_entity_map" lem ON lem.target_id = m.id
      WHERE lem.source_system = 'hospitalbooks'
        AND lem.source_table = ${SOURCE_TABLE}
        AND lem.target_model = 'Medication'
        AND lem.run_key = ${RUN_KEY}
    )
    SELECT
      COUNT(*)::bigint AS total,
      COUNT(*) FILTER (
        WHERE status = 'dispensed' AND "dispensedAt" IS NOT NULL
          AND "dispensedQuantity" IS NULL AND "dispensedById" IS NULL
          AND "dispensingStartedAt" IS NULL AND "dispensingStartedById" IS NULL
          AND "administeredAt" IS NULL AND "administeredById" IS NULL
          AND "dispensedBatchNumber" IS NULL AND "dispensedExpiryDate" IS NULL
          AND "dispensedUnitCost" IS NULL AND "dispensedUnitPrice" IS NULL
      )::bigint AS eligible,
      COUNT(*) FILTER (WHERE status <> 'dispensed')::bigint AS "wrongStatus",
      COUNT(*) FILTER (WHERE "dispensedAt" IS NULL)::bigint AS "missingDispenseDate",
      COUNT(*) FILTER (WHERE "dispensedQuantity" IS NOT NULL)::bigint AS "hasDispensedQuantity",
      COUNT(*) FILTER (WHERE "dispensedById" IS NOT NULL)::bigint AS "hasDispensedBy",
      COUNT(*) FILTER (WHERE "dispensingStartedAt" IS NOT NULL OR "dispensingStartedById" IS NOT NULL)::bigint AS "hasDispensingStarted",
      COUNT(*) FILTER (WHERE "administeredAt" IS NOT NULL OR "administeredById" IS NOT NULL)::bigint AS "hasAdministeredEvidence",
      COUNT(*) FILTER (WHERE "dispensedBatchNumber" IS NOT NULL OR "dispensedExpiryDate" IS NOT NULL
        OR "dispensedUnitCost" IS NOT NULL OR "dispensedUnitPrice" IS NOT NULL)::bigint AS "hasBatchEvidence",
      (SELECT COUNT(*) FROM imported i JOIN "medication_doses" d ON d."medicationId" = i.id)::bigint AS "linkedDoses",
      (SELECT COUNT(*) FROM imported i JOIN "insurance_claim_items" c ON c."medicationId" = i.id)::bigint AS "linkedClaims",
      (SELECT COUNT(*) FROM imported i JOIN "StockTransaction" s ON s."medicationId" = i.id)::bigint AS "linkedStockTransactions"
    FROM imported
  `);
  return rows[0];
}

function numbers(a: Audit) {
  return Object.fromEntries(Object.entries(a).map(([k, v]) => [k, Number(v)]));
}

function assertSafe(a: Audit) {
  const x = numbers(a);
  if (x.total !== EXPECTED_TOTAL) throw new Error(`Expected ${EXPECTED_TOTAL} imported rows; found ${x.total}. No changes made.`);
  if (x.eligible !== EXPECTED_TOTAL) throw new Error(`Only ${x.eligible}/${EXPECTED_TOTAL} rows meet the strict repair criteria. No changes made.`);
  if (x.linkedDoses || x.linkedClaims || x.linkedStockTransactions) throw new Error('Downstream dose, claim, or stock transaction links exist. No changes made.');
}

async function main() {
  const target = argValue('confirm-target');
  if (apply && target !== 'veridian_hms') throw new Error('Apply requires --confirm-target=veridian_hms');
  const before = await audit(prisma);
  const summary = numbers(before);
  console.log('Legacy prescription dispensing-state repair');
  console.log(JSON.stringify({ runKey: RUN_KEY, apply, expectedRows: EXPECTED_TOTAL, audit: summary }, null, 2));
  assertSafe(before);

  const outDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const reportPath = path.join(outDir, `legacy-prescriptions-repair-${apply ? 'apply' : 'dryrun'}-${stamp}.json`);
  if (!apply) {
    await writeFile(reportPath, JSON.stringify({ runKey: RUN_KEY, apply, audit: summary, planned: { status: 'prescribed', dispensedAt: null, rows: EXPECTED_TOTAL }, changed: 0 }, null, 2), 'utf8');
    console.log(`Report: ${path.relative(process.cwd(), reportPath)}`);
    console.log('Dry run only. Nothing was written.');
    return;
  }

  const changed = await prisma.$transaction(async tx => {
    const current = await audit(tx);
    assertSafe(current);
    return tx.$executeRaw(Prisma.sql`
      UPDATE "Medication" AS m
      SET "status" = 'prescribed'::"MedicationStatus",
          "dispensedAt" = NULL,
          "updatedAt" = NOW()
      FROM "legacy_entity_map" AS lem
      WHERE lem.target_id = m.id
        AND lem.source_system = 'hospitalbooks'
        AND lem.source_table = ${SOURCE_TABLE}
        AND lem.target_model = 'Medication'
        AND lem.run_key = ${RUN_KEY}
        AND m.status = 'dispensed'
        AND m."dispensedAt" IS NOT NULL
        AND m."dispensedQuantity" IS NULL
        AND m."dispensedById" IS NULL
        AND m."dispensingStartedAt" IS NULL
        AND m."dispensingStartedById" IS NULL
        AND m."administeredAt" IS NULL
        AND m."administeredById" IS NULL
        AND m."dispensedBatchNumber" IS NULL
        AND m."dispensedExpiryDate" IS NULL
        AND m."dispensedUnitCost" IS NULL
        AND m."dispensedUnitPrice" IS NULL
        AND NOT EXISTS (SELECT 1 FROM "medication_doses" d WHERE d."medicationId" = m.id)
        AND NOT EXISTS (SELECT 1 FROM "insurance_claim_items" c WHERE c."medicationId" = m.id)
        AND NOT EXISTS (SELECT 1 FROM "StockTransaction" s WHERE s."medicationId" = m.id)
    `);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 120000 });

  const after = await audit(prisma);
  const result = { runKey: RUN_KEY, apply, before: summary, changed, after: numbers(after) };
  await writeFile(reportPath, JSON.stringify(result, null, 2), 'utf8');
  console.log(`Report: ${path.relative(process.cwd(), reportPath)}`);
  console.log(JSON.stringify(result, null, 2));
  if (changed !== EXPECTED_TOTAL || Number(after.eligible) !== 0) {
    throw new Error('Post-repair verification did not match the expected outcome. Review the report immediately.');
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
