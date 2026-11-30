-- Create a simple supplier directory and link existing purchase invoices.
-- Keep this migration safe to retry if PostgreSQL applied some statements before
-- a previous attempt failed.
CREATE TABLE IF NOT EXISTS "suppliers" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contactPerson" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "suppliers_name_key" ON "suppliers"("name");
CREATE INDEX IF NOT EXISTS "suppliers_name_idx" ON "suppliers"("name");
CREATE INDEX IF NOT EXISTS "suppliers_isActive_idx" ON "suppliers"("isActive");

-- Prisma's Invoice model has no @@map, so PostgreSQL stores it as "Invoice",
-- not the lowercase plural name "invoices".
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "supplierId" TEXT;

-- Preserve historical supplier names by creating one supplier record per
-- distinct non-empty name, then linking the old invoices to those records.
INSERT INTO "suppliers" ("id", "name", "createdAt", "updatedAt")
SELECT
    'sup_' || SUBSTRING(MD5(LOWER(BTRIM("supplierName"))), 1, 24),
    MIN(BTRIM("supplierName")),
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "Invoice"
WHERE BTRIM(COALESCE("supplierName", '')) <> ''
GROUP BY LOWER(BTRIM("supplierName"))
ON CONFLICT ("name") DO NOTHING;

UPDATE "Invoice" AS invoice
SET "supplierId" = supplier."id"
FROM "suppliers" AS supplier
WHERE LOWER(BTRIM(invoice."supplierName")) = LOWER(BTRIM(supplier."name"))
  AND invoice."supplierId" IS NULL;

CREATE INDEX IF NOT EXISTS "Invoice_supplierId_idx" ON "Invoice"("supplierId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'Invoice_supplierId_fkey'
      AND conrelid = '"Invoice"'::regclass
  ) THEN
    ALTER TABLE "Invoice"
    ADD CONSTRAINT "Invoice_supplierId_fkey"
    FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
