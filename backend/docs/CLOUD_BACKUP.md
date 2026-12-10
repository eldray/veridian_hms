# Encrypted cloud backup

Every backup is **encrypted on the hospital server** (AES-256-GCM) before it is uploaded, so the cloud
provider only ever holds unreadable files. When the internet is down, backups wait on the server and
upload automatically (checked every 15 minutes) once it returns.

## What runs
- **01:00 Africa/Accra daily**: a database backup is taken (`pg_dump`, validated with `pg_restore --list`).
- **Every 15 minutes**: any backup not yet in the cloud is encrypted, uploaded and verified (the object size in the bucket must match). Only then is it marked synced.
- Super Admin: `GET /api/backup/cloud/status` (pending files, last sync, last error) and `POST /api/backup/cloud/sync` (sync now).

## One-time setup
1. Create a **private** bucket. Recommended: AWS S3 in `af-south-1` (Cape Town), "Block all public access" on, versioning on, and a lifecycle rule (e.g. keep 90 days of daily backups, then expire).
2. Create an IAM user for Veridian with only `s3:PutObject`, `s3:GetObject` (for restore tests) and `s3:ListBucket` on that bucket. It must not be able to delete objects, so ransomware on the server cannot erase your off-site copies.
3. Generate the encryption key: `npx tsx scripts/decryptBackup.ts --generate-key`.
   **Store a copy of this key offline (printed and sealed, and with a second trusted person).** Without it the cloud backups cannot be opened, and nobody, including us, can recover them.
4. Set the variables from `.env.example` in the server's environment and restart Veridian.
5. Check `GET /api/backup/cloud/status`: `configured: true`, `pending` empties after a few minutes.

## Restoring from the cloud
1. Download `veridian/backup-….backup.enc` from the bucket.
2. `BACKUP_ENCRYPTION_KEY=<key> npx tsx scripts/decryptBackup.ts backup-….backup.enc backup-….backup`
3. Restore the `.backup` file from the Backup screen, or `pg_restore`.
4. **Do a test restore on a spare machine every month.** An untested backup is not a backup.

## Notes
- Other S3-compatible providers work by setting `BACKUP_S3_ENDPOINT`.
- Local backups are still kept (last 50). Keep the server's own disk encrypted and take a monthly copy to an offline drive.
- If the key is lost, or the bucket credentials are removed, new backups stay pending and `lastError` shows why.
