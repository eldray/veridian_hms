-- Optional international (LOINC) code for lab test templates
ALTER TABLE "LabTestTemplate" ADD COLUMN IF NOT EXISTS "loincCode" TEXT;
