import crypto from 'crypto';
import fs from 'fs';
import { appendFile, open, writeFile } from 'fs/promises';
import { pipeline } from 'stream/promises';

/**
 * Client-side encryption for off-site backups. The file is encrypted on the hospital server with
 * AES-256-GCM before it leaves the building, so the cloud provider only ever stores ciphertext.
 * Layout: "VBK1" | 12-byte IV | ciphertext | 16-byte GCM tag.
 */
const MAGIC = Buffer.from('VBK1');
const IV_LEN = 12;
const TAG_LEN = 16;
export const HEADER_LEN = MAGIC.length + IV_LEN;

/** Accepts a 32-byte key as 64 hex characters or base64. */
export function parseBackupKey(raw: string | undefined): Buffer {
  const value = String(raw || '').trim();
  if (!value) throw new Error('BACKUP_ENCRYPTION_KEY is not set');
  const key = /^[0-9a-fA-F]{64}$/.test(value) ? Buffer.from(value, 'hex') : Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error('BACKUP_ENCRYPTION_KEY must be 32 bytes (64 hex characters or base64)');
  return key;
}

export const generateBackupKey = (): string => crypto.randomBytes(32).toString('base64');

export async function encryptFile(source: string, dest: string, key: Buffer): Promise<void> {
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  await writeFile(dest, Buffer.concat([MAGIC, iv]), { mode: 0o600 });
  await pipeline(fs.createReadStream(source), cipher, fs.createWriteStream(dest, { flags: 'a', mode: 0o600 }));
  await appendFile(dest, cipher.getAuthTag());
}

export async function decryptFile(source: string, dest: string, key: Buffer): Promise<void> {
  const fh = await open(source, 'r');
  try {
    const { size } = await fh.stat();
    if (size < HEADER_LEN + TAG_LEN) throw new Error('Not a Veridian encrypted backup (too small)');
    const header = Buffer.alloc(HEADER_LEN);
    await fh.read(header, 0, HEADER_LEN, 0);
    if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Not a Veridian encrypted backup (bad header)');
    const tag = Buffer.alloc(TAG_LEN);
    await fh.read(tag, 0, TAG_LEN, size - TAG_LEN);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, header.subarray(MAGIC.length));
    decipher.setAuthTag(tag);
    await pipeline(
      fs.createReadStream(source, { start: HEADER_LEN, end: size - TAG_LEN - 1 }),
      decipher,
      fs.createWriteStream(dest, { mode: 0o600 }),
    );
  } finally {
    await fh.close();
  }
}
