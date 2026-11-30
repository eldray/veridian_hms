-- Link each medication dispensing movement to the prescription that caused it.
ALTER TABLE "StockTransaction"
ADD COLUMN "medicationId" TEXT;

CREATE INDEX "StockTransaction_medicationId_idx"
ON "StockTransaction"("medicationId");

-- Backfill only unambiguous historical matches. The exact encounter, stock item,
-- dispensing user, quantity and a narrow timestamp window must identify one sale
-- for one medication. Ambiguous legacy rows stay NULL and are rejected by the
-- correction workflow rather than risking restoration of the wrong stock.
WITH candidate_pairs AS (
  SELECT
    medication.id AS "medicationId",
    movement.id AS "stockTransactionId",
    COUNT(*) OVER (PARTITION BY medication.id) AS medication_match_count,
    COUNT(*) OVER (PARTITION BY movement.id) AS movement_match_count
  FROM "Medication" medication
  JOIN "StockTransaction" movement
    ON movement."stockItemId" = medication."stockItemId"
   AND movement."transactionType" = 'sale'
   AND movement."reference" = 'Encounter ' || medication."attendanceId"
   AND movement."performedBy" = medication."dispensedById"
   AND movement."quantity" = COALESCE(medication."dispensedQuantity", medication."quantity")
   AND movement."transactionDate" BETWEEN medication."dispensedAt" - INTERVAL '2 minutes'
                                      AND medication."dispensedAt" + INTERVAL '2 minutes'
  WHERE medication."status" = 'dispensed'
    AND medication."dispensedAt" IS NOT NULL
    AND medication."dispensedById" IS NOT NULL
    AND medication."stockItemId" IS NOT NULL
    AND movement."medicationId" IS NULL
),
unambiguous_pairs AS (
  SELECT "medicationId", "stockTransactionId"
  FROM candidate_pairs
  WHERE medication_match_count = 1
    AND movement_match_count = 1
)
UPDATE "StockTransaction" movement
SET "medicationId" = pair."medicationId"
FROM unambiguous_pairs pair
WHERE movement.id = pair."stockTransactionId";
