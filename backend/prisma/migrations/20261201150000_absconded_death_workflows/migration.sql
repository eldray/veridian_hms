ALTER TYPE "AttendanceStatus" ADD VALUE IF NOT EXISTS 'expired';

ALTER TABLE "Patient"
  ADD COLUMN "isDeceased" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN "deceasedAt" TIMESTAMP(3);

ALTER TABLE "Attendance"
  ADD COLUMN "deathDateTime" TIMESTAMP(3),
  ADD COLUMN "deathLocation" TEXT,
  ADD COLUMN "deathCause" TEXT,
  ADD COLUMN "deathNotes" TEXT,
  ADD COLUMN "deathRecordedById" TEXT;

CREATE INDEX "Patient_isDeceased_idx" ON "Patient"("isDeceased");
CREATE INDEX "Attendance_deathDateTime_idx" ON "Attendance"("deathDateTime");
