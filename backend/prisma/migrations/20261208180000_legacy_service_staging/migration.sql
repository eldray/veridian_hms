-- Legacy SQL Server service migration staging.
-- Source values are retained in JSONB; extraction must serialize every source
-- column to text (including NULLs) to avoid numeric/date precision loss.
CREATE TABLE "legacy_import_batches" (
    "id" TEXT NOT NULL,
    "sourceSystem" TEXT NOT NULL,
    "sourceDatabase" TEXT NOT NULL,
    "sourceSchema" TEXT NOT NULL DEFAULT 'dbo',
    "sourceTable" TEXT NOT NULL,
    "batchKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'staged',
    "expectedCount" INTEGER,
    "importedCount" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "legacy_import_batches_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "legacy_import_records" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "sourceSystem" TEXT NOT NULL,
    "sourceDatabase" TEXT NOT NULL,
    "sourceSchema" TEXT NOT NULL,
    "sourceTable" TEXT NOT NULL,
    "sourcePrimaryKey" TEXT NOT NULL,
    "recordHash" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "importedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "legacy_import_records_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "legacy_service_mappings" (
    "id" TEXT NOT NULL,
    "sourceSystem" TEXT NOT NULL,
    "sourceDatabase" TEXT NOT NULL,
    "sourceServiceId" INTEGER NOT NULL,
    "sourceCode" TEXT,
    "sourceDescription" TEXT,
    "targetServiceCatalogId" TEXT,
    "mappingStatus" TEXT NOT NULL DEFAULT 'unmapped',
    "mappingNotes" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "legacy_service_mappings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "legacy_import_batches_sourceSystem_sourceDatabase_sourceSchema_sourceTable_batchKey_key"
ON "legacy_import_batches"("sourceSystem", "sourceDatabase", "sourceSchema", "sourceTable", "batchKey");
CREATE INDEX "legacy_import_batches_status_createdAt_idx"
ON "legacy_import_batches"("status", "createdAt");
CREATE INDEX "legacy_import_batches_sourceTable_createdAt_idx"
ON "legacy_import_batches"("sourceTable", "createdAt");

CREATE UNIQUE INDEX "legacy_import_records_sourceSystem_sourceDatabase_sourceSchema_sourceTable_sourcePrimaryKey_key"
ON "legacy_import_records"("sourceSystem", "sourceDatabase", "sourceSchema", "sourceTable", "sourcePrimaryKey");
CREATE INDEX "legacy_import_records_batchId_idx"
ON "legacy_import_records"("batchId");
CREATE INDEX "legacy_import_records_sourceTable_sourcePrimaryKey_idx"
ON "legacy_import_records"("sourceTable", "sourcePrimaryKey");
CREATE INDEX "legacy_import_records_recordHash_idx"
ON "legacy_import_records"("recordHash");

CREATE UNIQUE INDEX "legacy_service_mappings_sourceSystem_sourceDatabase_sourceServiceId_key"
ON "legacy_service_mappings"("sourceSystem", "sourceDatabase", "sourceServiceId");
CREATE INDEX "legacy_service_mappings_mappingStatus_idx"
ON "legacy_service_mappings"("mappingStatus");
CREATE INDEX "legacy_service_mappings_targetServiceCatalogId_idx"
ON "legacy_service_mappings"("targetServiceCatalogId");

ALTER TABLE "legacy_import_records"
ADD CONSTRAINT "legacy_import_records_batchId_fkey"
FOREIGN KEY ("batchId") REFERENCES "legacy_import_batches"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
