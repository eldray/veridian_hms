import { describe, expect, it, beforeEach } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { decryptFile, encryptFile, generateBackupKey, parseBackupKey } from '../src/modules/backup/BackupCrypto';
import { CloudBackupService, CloudStore, readCloudConfig } from '../src/modules/backup/CloudBackupService';

const KEY = generateBackupKey();
const env = (over: Record<string, string> = {}) => ({
  BACKUP_CLOUD_ENABLED: 'true', BACKUP_S3_BUCKET: 'b', BACKUP_S3_ACCESS_KEY_ID: 'a', BACKUP_S3_SECRET_ACCESS_KEY: 's', BACKUP_ENCRYPTION_KEY: KEY, ...over,
}) as NodeJS.ProcessEnv;

class FakeStore implements CloudStore {
  objects = new Map<string, number>();
  online = true;
  async put(key: string, filePath: string) {
    if (!this.online) throw new Error('getaddrinfo ENOTFOUND');
    const n = (await fs.stat(filePath)).size; this.objects.set(key, n); return n;
  }
  async size(key: string) { return this.objects.get(key) ?? null; }
}

let dir: string;
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vbk-')); });

describe('backup encryption', () => {
  it('round-trips a file and the ciphertext does not contain the plaintext', async () => {
    const src = path.join(dir, 'a.backup'); const enc = path.join(dir, 'a.enc'); const out = path.join(dir, 'a.out');
    const data = Buffer.from('PATIENT: Kofi Mensah '.repeat(5000));
    await fs.writeFile(src, data);
    const key = parseBackupKey(KEY);
    await encryptFile(src, enc, key);
    expect((await fs.readFile(enc)).includes('Kofi Mensah')).toBe(false);
    await decryptFile(enc, out, key);
    expect((await fs.readFile(out)).equals(data)).toBe(true);
  });

  it('refuses a wrong key or a tampered file', async () => {
    const src = path.join(dir, 'a.backup'); const enc = path.join(dir, 'a.enc');
    await fs.writeFile(src, 'secret data');
    await encryptFile(src, enc, parseBackupKey(KEY));
    await expect(decryptFile(enc, path.join(dir, 'x'), parseBackupKey(generateBackupKey()))).rejects.toThrow();
    const bytes = await fs.readFile(enc); bytes[20] ^= 1; await fs.writeFile(enc, bytes);
    await expect(decryptFile(enc, path.join(dir, 'y'), parseBackupKey(KEY))).rejects.toThrow();
  });

  it('rejects keys that are not 32 bytes', () => {
    expect(() => parseBackupKey('short')).toThrow();
    expect(() => parseBackupKey('')).toThrow();
  });
});

describe('cloud sync', () => {
  it('reports configuration problems and does nothing when disabled', async () => {
    expect(readCloudConfig({ BACKUP_CLOUD_ENABLED: 'true' } as any).problems.length).toBeGreaterThan(0);
    const svc = new CloudBackupService(dir, {} as any, new FakeStore());
    await fs.writeFile(path.join(dir, 'x.backup'), 'd');
    expect((await svc.syncPending()).uploaded).toEqual([]);
  });

  it('uploads pending backups once, encrypted, and marks them synced', async () => {
    const store = new FakeStore();
    await fs.writeFile(path.join(dir, 'b1.backup'), 'one'); await fs.writeFile(path.join(dir, 'b2.backup'), 'two');
    const svc = new CloudBackupService(dir, env(), store);
    const r = await svc.syncPending();
    expect(r.uploaded).toEqual(['b1.backup', 'b2.backup']);
    expect([...store.objects.keys()]).toEqual(['veridian/b1.backup.enc', 'veridian/b2.backup.enc']);
    expect((await svc.syncPending()).uploaded).toEqual([]);
    expect((await svc.status()).pending).toEqual([]);
    expect((await fs.readdir(path.join(dir, 'tmp'))).length).toBe(0);
  });

  it('keeps backups pending while offline and uploads them when the internet returns', async () => {
    const store = new FakeStore(); store.online = false;
    await fs.writeFile(path.join(dir, 'b1.backup'), 'one');
    const svc = new CloudBackupService(dir, env(), store);
    const down = await svc.syncPending();
    expect(down.failed).toMatch(/ENOTFOUND/); expect(down.pending).toBe(1);
    expect((await svc.status()).lastError).toMatch(/ENOTFOUND/);
    store.online = true;
    expect((await svc.syncPending()).uploaded).toEqual(['b1.backup']);
    expect((await svc.status()).lastError).toBeNull();
  });
});

describe('second destination', () => {
  const two = () => env({ BACKUP2_S3_BUCKET: 'b2', BACKUP2_S3_ACCESS_KEY_ID: 'a', BACKUP2_S3_SECRET_ACCESS_KEY: 's', BACKUP2_S3_ENDPOINT: 'https://s3.example.com', BACKUP2_S3_PREFIX: 'copy/' });

  it('uploads each backup to both destinations before marking it synced', async () => {
    const a = new FakeStore(), b = new FakeStore();
    await fs.writeFile(path.join(dir, 'b1.backup'), 'one');
    const svc = new CloudBackupService(dir, two(), { primary: a, secondary: b });
    expect((await svc.syncPending()).uploaded).toEqual(['b1.backup']);
    expect([...a.objects.keys()]).toEqual(['veridian/b1.backup.enc']);
    expect([...b.objects.keys()]).toEqual(['copy/b1.backup.enc']);
    expect((await svc.status()).destinations.map((d) => d.id)).toEqual(['primary', 'secondary']);
  });

  it('a failing second destination does not stop the first, and is retried later', async () => {
    const a = new FakeStore(), b = new FakeStore(); b.online = false;
    await fs.writeFile(path.join(dir, 'b1.backup'), 'one'); await fs.writeFile(path.join(dir, 'b2.backup'), 'two');
    const svc = new CloudBackupService(dir, two(), { primary: a, secondary: b });
    const r = await svc.syncPending();
    expect([...a.objects.keys()].length).toBe(2);          // primary has both
    expect(r.uploaded).toEqual([]); expect(r.pending).toBe(2); // still owed to the second destination
    expect(r.failed).toMatch(/secondary/);
    b.online = true;
    expect((await svc.syncPending()).uploaded).toEqual(['b1.backup', 'b2.backup']);
    expect(a.objects.size).toBe(2); expect(b.objects.size).toBe(2);
  });

  it('treats a backup synced by the single-destination version as done for the primary', async () => {
    await fs.writeFile(path.join(dir, 'b1.backup'), 'one');
    await fs.writeFile(path.join(dir, 'b1.backup.cloud.json'), JSON.stringify({ uploadedAt: 'x', key: 'veridian/b1.backup.enc', bytes: 1, sha256: 'y' }));
    const a = new FakeStore();
    const svc = new CloudBackupService(dir, env(), a);
    expect(await svc.pending()).toEqual([]);
  });
});
