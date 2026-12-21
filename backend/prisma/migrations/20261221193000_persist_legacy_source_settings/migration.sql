ALTER TABLE "hospitals"
  ADD COLUMN "legacy_facility_name" TEXT,
  ADD COLUMN "legacy_facility_slug" TEXT,
  ADD COLUMN "legacy_sql_server" TEXT,
  ADD COLUMN "legacy_sql_database" TEXT,
  ADD COLUMN "legacy_sql_port" INTEGER NOT NULL DEFAULT 1433,
  ADD COLUMN "legacy_sql_schema" TEXT,
  ADD COLUMN "legacy_sql_username" TEXT,
  ADD COLUMN "legacy_sql_password_encrypted" TEXT;
