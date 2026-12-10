CREATE TABLE "legacy_archive_runs" (
  "id" TEXT NOT NULL,
  "sourceSystem" TEXT NOT NULL,
  "sourceServer" TEXT NOT NULL,
  "sourceDatabase" TEXT NOT NULL,
  "runKey" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'running',
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  "errorMessage" TEXT,
  CONSTRAINT "legacy_archive_runs_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "legacy_archive_tables" (
  "id" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "sourceSchema" TEXT NOT NULL,
  "sourceTable" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "hasPrimaryKey" BOOLEAN NOT NULL,
  "primaryKey" JSONB NOT NULL,
  "expectedCount" BIGINT,
  "archivedCount" BIGINT NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "errorMessage" TEXT,
  CONSTRAINT "legacy_archive_tables_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "legacy_archive_rows" (
  "id" TEXT NOT NULL,
  "tableId" TEXT NOT NULL,
  "rowOrdinal" BIGINT NOT NULL,
  "sourcePrimaryKey" TEXT,
  "recordHash" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "archivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "legacy_archive_rows_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "legacy_archive_runs_sourceSystem_sourceDatabase_runKey_key" ON "legacy_archive_runs"("sourceSystem","sourceDatabase","runKey");
CREATE INDEX "legacy_archive_runs_status_startedAt_idx" ON "legacy_archive_runs"("status","startedAt");
CREATE UNIQUE INDEX "legacy_archive_tables_runId_sourceSchema_sourceTable_key" ON "legacy_archive_tables"("runId","sourceSchema","sourceTable");
CREATE INDEX "legacy_archive_tables_runId_status_idx" ON "legacy_archive_tables"("runId","status");
CREATE UNIQUE INDEX "legacy_archive_rows_tableId_rowOrdinal_key" ON "legacy_archive_rows"("tableId","rowOrdinal");
CREATE INDEX "legacy_archive_rows_tableId_sourcePrimaryKey_idx" ON "legacy_archive_rows"("tableId","sourcePrimaryKey");
CREATE INDEX "legacy_archive_rows_recordHash_idx" ON "legacy_archive_rows"("recordHash");
ALTER TABLE "legacy_archive_tables" ADD CONSTRAINT "legacy_archive_tables_runId_fkey" FOREIGN KEY ("runId") REFERENCES "legacy_archive_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "legacy_archive_rows" ADD CONSTRAINT "legacy_archive_rows_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "legacy_archive_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;
