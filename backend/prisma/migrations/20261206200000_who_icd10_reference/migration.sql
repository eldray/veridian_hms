CREATE TABLE "WhoIcd10" (
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  CONSTRAINT "WhoIcd10_pkey" PRIMARY KEY ("code")
);
CREATE INDEX "WhoIcd10_name_idx" ON "WhoIcd10"("name");

ALTER TABLE "Diagnosis" ADD COLUMN "isCurated" BOOLEAN NOT NULL DEFAULT true;
