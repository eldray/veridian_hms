/**
 * Decrypts an off-site backup downloaded from the cloud bucket.
 *   BACKUP_ENCRYPTION_KEY=... npx tsx scripts/decryptBackup.ts backup-XXXX.backup.enc backup-XXXX.backup
 * Then restore with pg_restore (or the Restore screen). Also: `--generate-key` prints a new key.
 */
import { decryptFile, generateBackupKey, parseBackupKey } from '../src/modules/backup/BackupCrypto';

(async () => {
  const [a, b] = process.argv.slice(2);
  if (a === '--generate-key') { console.log(generateBackupKey()); return; }
  if (!a || !b) { console.error('Usage: decryptBackup.ts <input.enc> <output.backup>   |   --generate-key'); process.exit(1); }
  await decryptFile(a, b, parseBackupKey(process.env.BACKUP_ENCRYPTION_KEY));
  console.log(`Decrypted to ${b}`);
})().catch((e) => { console.error(`Decrypt failed: ${e.message} (wrong key or damaged file)`); process.exit(1); });
