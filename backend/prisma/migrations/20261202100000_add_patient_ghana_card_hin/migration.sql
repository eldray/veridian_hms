-- Persist Ghana Card and NHIA-issued HIN separately from the legacy NHIS card number.
-- Both remain TEXT so the HIN's leading zeroes are preserved.
ALTER TABLE "Patient" ADD COLUMN "ghanaCardNumber" TEXT;
ALTER TABLE "Patient" ADD COLUMN "hinNumber" TEXT;
CREATE INDEX "Patient_ghanaCardNumber_idx" ON "Patient"("ghanaCardNumber");
CREATE INDEX "Patient_hinNumber_idx" ON "Patient"("hinNumber");
