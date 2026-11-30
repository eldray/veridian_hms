-- Create a simple supplier directory and link existing purchase invoices.
CREATE TABLE "suppliers" (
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

CREATE UNIQUE INDEX "suppliers_name_key" ON "suppliers"("name");
CREATE INDEX "suppliers_name_idx" ON "suppliers"("name");
CREATE INDEX "suppliers_isActive_idx" ON "suppliers"("isActive");

ALTER TABLE "invoices" ADD COLUMN "supplierId" TEXT;

-- Preserve historical supplier names by creating one supplier record per
-- distinct non-empty name, then linking the old invoices to those records.
INSERT INTO "suppliers" ("id", "name", "createdAt", "updatedAt")
SELECT
    'sup_' || SUBSTRING(MD5(LOWER(BTRIM("supplierName"))), 1, 24),
    MIN(BTRIM("supplierName")),
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "invoices"
WHERE BTRIM(COALESCE("supplierName", '')) <> ''
GROUP BY LOWER(BTRIM("supplierName"))
ON CONFLICT ("name") DO NOTHING;

UPDATE "invoices" AS invoice
SET "supplierId" = supplier."id"
FROM "suppliers" AS supplier
WHERE LOWER(BTRIM(invoice."supplierName")) = LOWER(supplier."name");

CREATE INDEX "invoices_supplierId_idx" ON "invoices"("supplierId");

ALTER TABLE "invoices"
ADD CONSTRAINT "invoices_supplierId_fkey"
FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
