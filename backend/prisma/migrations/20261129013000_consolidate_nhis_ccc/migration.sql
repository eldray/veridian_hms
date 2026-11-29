-- Consolidate legacy duplicate CCC values into the canonical Attendance.nhisCCC field.
UPDATE "Attendance"
SET "nhisCCC" = COALESCE(NULLIF(BTRIM("nhisCCC"), ''), NULLIF(BTRIM("nhisCCCCode"), ''))
WHERE NULLIF(BTRIM("nhisCCC"), '') IS NULL
  AND NULLIF(BTRIM("nhisCCCCode"), '') IS NOT NULL;

DROP INDEX IF EXISTS "Attendance_nhisCCCCode_idx";
ALTER TABLE "Attendance" DROP COLUMN IF EXISTS "nhisCCCCode";
