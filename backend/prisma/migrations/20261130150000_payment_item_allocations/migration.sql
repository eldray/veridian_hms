-- Persist the exact bill lines covered by each patient payment.
-- IF NOT EXISTS makes recovery safe when a previous attempt stopped part-way
-- through this migration (PostgreSQL may retain statements executed before the error).
CREATE TABLE IF NOT EXISTS "payment_allocations" (
  "id" TEXT NOT NULL,
  "paymentId" TEXT NOT NULL,
  "billLineItemId" TEXT NOT NULL,
  "amount" DECIMAL(15,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_allocations_paymentId_billLineItemId_key"
  ON "payment_allocations"("paymentId", "billLineItemId");
CREATE INDEX IF NOT EXISTS "payment_allocations_billLineItemId_idx"
  ON "payment_allocations"("billLineItemId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'payment_allocations_paymentId_fkey'
      AND conrelid = '"payment_allocations"'::regclass
  ) THEN
    ALTER TABLE "payment_allocations"
      ADD CONSTRAINT "payment_allocations_paymentId_fkey"
      FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'payment_allocations_billLineItemId_fkey'
      AND conrelid = '"payment_allocations"'::regclass
  ) THEN
    ALTER TABLE "payment_allocations"
      ADD CONSTRAINT "payment_allocations_billLineItemId_fkey"
      FOREIGN KEY ("billLineItemId") REFERENCES "bill_line_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- The Prisma model maps to the snake_case table name. Do not use the model
-- name ("MomoPaymentIntent") as a PostgreSQL table identifier.
ALTER TABLE "momo_payment_intents"
  ADD COLUMN IF NOT EXISTS "selectedLineItemIds" JSONB;

-- Keep the cashier's original selection separately from the lines that
-- received money, so partial-payment retries remain idempotent.
ALTER TABLE "Payment"
  ADD COLUMN IF NOT EXISTS "selectedLineItemIds" JSONB;
