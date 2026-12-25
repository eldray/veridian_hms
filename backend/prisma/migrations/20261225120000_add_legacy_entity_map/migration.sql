-- Crosswalk from legacy (HospitalBooks) rows to the Veridian records created from them.
-- Makes the cutover import repeatable: a legacy row that is already mapped is never created twice,
-- and every Veridian record can be traced back to its legacy primary key.
CREATE TABLE "legacy_entity_map" (
  "id" TEXT NOT NULL,
  "source_system" TEXT NOT NULL DEFAULT 'hospitalbooks',
  "source_table" TEXT NOT NULL,
  "source_key" TEXT NOT NULL,
  "target_model" TEXT NOT NULL,
  "target_id" TEXT NOT NULL,
  "run_key" TEXT NOT NULL,
  "imported_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "legacy_entity_map_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "legacy_entity_map_source_system_source_table_source_key_key"
  ON "legacy_entity_map"("source_system", "source_table", "source_key");
CREATE INDEX "legacy_entity_map_target_model_target_id_idx"
  ON "legacy_entity_map"("target_model", "target_id");
CREATE INDEX "legacy_entity_map_run_key_idx" ON "legacy_entity_map"("run_key");
