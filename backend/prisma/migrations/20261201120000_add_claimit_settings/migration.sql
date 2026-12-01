-- Persist CLAIM-it connection settings on the hospital record.
-- The password column contains AES-256-GCM ciphertext, never a plaintext credential.
ALTER TABLE "hospitals"
  ADD COLUMN IF NOT EXISTS "claimit_base_url" TEXT,
  ADD COLUMN IF NOT EXISTS "claimit_username" TEXT,
  ADD COLUMN IF NOT EXISTS "claimit_password_encrypted" TEXT,
  ADD COLUMN IF NOT EXISTS "claimit_format" TEXT NOT NULL DEFAULT 'json',
  ADD COLUMN IF NOT EXISTS "claimit_enabled" BOOLEAN NOT NULL DEFAULT false;
