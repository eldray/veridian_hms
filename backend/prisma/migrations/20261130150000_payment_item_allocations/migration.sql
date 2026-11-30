-- Persist the exact bill lines covered by each patient payment.
CREATE TABLE "payment_allocations" (
  "id" TEXT NOT NULL,
  "paymentId" TEXT NOT NULL,
  "billLineItemId" TEXT NOT NULL,
  "amount" DECIMAL(15,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "payment_allocations_paymentId_billLineItemId_key"
  ON "payment_allocations"("paymentId", "billLineItemId");
CREATE INDEX "payment_allocations_billLineItemId_idx"
  ON "payment_allocations"("billLineItemId");
ALTER TABLE "payment_allocations"
  ADD CONSTRAINT "payment_allocations_paymentId_fkey"
  FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payment_allocations"
  ADD CONSTRAINT "payment_allocations_billLineItemId_fkey"
  FOREIGN KEY ("billLineItemId") REFERENCES "bill_line_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Mobile Money must carry the selected bill lines across the asynchronous provider callback.
ALTER TABLE "MomoPaymentIntent" ADD COLUMN "selectedLineItemIds" JSONB;

-- Keep the cashier's original selection separately from the lines that
-- received money, so partial-payment retries remain idempotent.
ALTER TABLE "Payment" ADD COLUMN "selectedLineItemIds" JSONB;
