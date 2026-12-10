-- Preserve source-row changes while keeping one canonical current row per source key.
CREATE TABLE "legacy_import_record_revisions" (
    "id" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "previousBatchId" TEXT,
    "sourceSystem" TEXT NOT NULL,
    "sourceDatabase" TEXT NOT NULL,
    "sourceSchema" TEXT NOT NULL,
    "sourceTable" TEXT NOT NULL,
    "sourcePrimaryKey" TEXT NOT NULL,
    "previousRecordHash" TEXT NOT NULL,
    "newRecordHash" TEXT NOT NULL,
    "previousPayload" JSONB NOT NULL,
    "newPayload" JSONB NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "legacy_import_record_revisions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "legacy_import_record_revisions_recordId_changedAt_idx"
ON "legacy_import_record_revisions"("recordId", "changedAt");
CREATE INDEX "legacy_import_record_revisions_batchId_idx"
ON "legacy_import_record_revisions"("batchId");
CREATE INDEX "legacy_import_record_revisions_sourceSystem_sourceDatabase_sourceSchema_sourceTable_sourcePrimaryKey_idx"
ON "legacy_import_record_revisions"("sourceSystem", "sourceDatabase", "sourceSchema", "sourceTable", "sourcePrimaryKey");

ALTER TABLE "legacy_import_record_revisions"
ADD CONSTRAINT "legacy_import_record_revisions_recordId_fkey"
FOREIGN KEY ("recordId") REFERENCES "legacy_import_records"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "legacy_import_record_revisions"
ADD CONSTRAINT "legacy_import_record_revisions_batchId_fkey"
FOREIGN KEY ("batchId") REFERENCES "legacy_import_batches"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "legacy_import_record_revisions"
ADD CONSTRAINT "legacy_import_record_revisions_previousBatchId_fkey"
FOREIGN KEY ("previousBatchId") REFERENCES "legacy_import_batches"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
