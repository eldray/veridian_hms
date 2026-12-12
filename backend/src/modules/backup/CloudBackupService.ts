import fs from 'fs/promises';
import { createReadStream } from 'fs';
import path from 'path';
import crypto from 'crypto';
import { S3Client, HeadObjectCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { encryptFile, parseBackupKey } from './BackupCrypto';

export interface CloudStore {
  /** Uploads the file and returns the stored size in bytes. */
  put(key: string, filePath: string, metadata: Record<string, string>): Promise<number>;
  /** Returns the stored size of an object, or null when it does not exist. */
  size(key: string): Promise<number | null>;
}

export interface CloudBackupStatus {
  enabled: boolean;
  configured: boolean;
  problems: string[];
  bucket?: string;
  region?: string;
  destinations: Array<{ id: string; bucket: string; region: string; endpoint: string | null }>;
  pending: string[];
  lastSyncAt: string | null;
  lastUploaded: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
  running: boolean;
}

export interface SyncResult { uploaded: string[]; failed: string | null; pending: number }

const MARKER = '.cloud.json';
const STATE_FILE = 'cloud-status.json';

export interface CloudDestination { id: 'primary' | 'secondary'; bucket: string; region: string; endpoint?: string; prefix: string; accessKeyId: string; secretAccessKey: string }

export function readCloudConfig(env: NodeJS.ProcessEnv = process.env) {
  const enabled = String(env.BACKUP_CLOUD_ENABLED || '').toLowerCase() === 'true';
  const problems: string[] = [];
  const destinations: CloudDestination[] = [];
  const dest = (id: 'primary' | 'secondary', p: string): CloudDestination => ({
    id, bucket: env[`${p}BUCKET`] || '', region: env[`${p}REGION`] || 'af-south-1', // AWS Cape Town: closest African region
    endpoint: env[`${p}ENDPOINT`] || undefined, // any S3-compatible provider (Backblaze B2, Wasabi, R2 ...)
    prefix: (env[`${p}PREFIX`] || 'veridian/').replace(/^\/+/, ''),
    accessKeyId: env[`${p}ACCESS_KEY_ID`] || '', secretAccessKey: env[`${p}SECRET_ACCESS_KEY`] || '',
  });
  if (enabled) {
    if (!env.BACKUP_S3_BUCKET) problems.push('BACKUP_S3_BUCKET is not set');
    if (!env.BACKUP_S3_ACCESS_KEY_ID || !env.BACKUP_S3_SECRET_ACCESS_KEY) problems.push('BACKUP_S3_ACCESS_KEY_ID / BACKUP_S3_SECRET_ACCESS_KEY are not set');
    try { parseBackupKey(env.BACKUP_ENCRYPTION_KEY); } catch (e: any) { problems.push(e.message); }
    destinations.push(dest('primary', 'BACKUP_S3_'));
    // Optional second copy at a different provider, same encryption key.
    if (env.BACKUP2_S3_BUCKET) {
      if (!env.BACKUP2_S3_ACCESS_KEY_ID || !env.BACKUP2_S3_SECRET_ACCESS_KEY) problems.push('BACKUP2_S3_ACCESS_KEY_ID / BACKUP2_S3_SECRET_ACCESS_KEY are not set');
      destinations.push(dest('secondary', 'BACKUP2_S3_'));
    }
  }
  return {
    enabled, problems, destinations,
    bucket: env.BACKUP_S3_BUCKET || '', region: env.BACKUP_S3_REGION || 'af-south-1',
    endpoint: env.BACKUP_S3_ENDPOINT || undefined, prefix: (env.BACKUP_S3_PREFIX || 'veridian/').replace(/^\/+/, ''),
  };
}

export class S3CloudStore implements CloudStore {
  private client: S3Client;
  constructor(private bucket: string, region: string, endpoint?: string, creds?: { accessKeyId: string; secretAccessKey: string }) {
    this.client = new S3Client({ region, endpoint, forcePathStyle: !!endpoint, credentials: creds });
  }
  async put(key: string, filePath: string, metadata: Record<string, string>): Promise<number> {
    await new Upload({
      client: this.client,
      params: { Bucket: this.bucket, Key: key, Body: createReadStream(filePath), Metadata: metadata, ServerSideEncryption: this.client.config.endpoint ? undefined : 'AES256' },
      queueSize: 2,
      partSize: 16 * 1024 * 1024,
    }).done();
    return (await this.size(key)) ?? 0;
  }
  async size(key: string): Promise<number | null> {
    try {
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return Number(head.ContentLength ?? 0);
    } catch (e: any) {
      if (e?.$metadata?.httpStatusCode === 404 || e?.name === 'NotFound') return null;
      throw e;
    }
  }
}

/**
 * Encrypts every local backup that has not yet reached the cloud and uploads it. Safe to call
 * repeatedly: a backup is marked as synced only after the object is verified in the bucket, and
 * when the internet is down the run stops cleanly and the same backups are retried next time.
 */
export class CloudBackupService {
  private running = false;
  private lastError: string | null = null;
  private lastAttemptAt: string | null = null;

  constructor(
    private backupDir = path.join(process.cwd(), 'backups'),
    private env: NodeJS.ProcessEnv = process.env,
    stores?: CloudStore | Partial<Record<'primary' | 'secondary', CloudStore>>,
  ) {
    if (stores) this.stores = typeof (stores as CloudStore).put === 'function' ? { primary: stores as CloudStore } : stores as any;
  }
  private stores: Partial<Record<'primary' | 'secondary', CloudStore>> = {};

  private config() { return readCloudConfig(this.env); }

  private getStore(d: CloudDestination): CloudStore {
    if (!this.stores[d.id]) this.stores[d.id] = new S3CloudStore(d.bucket, d.region, d.endpoint, { accessKeyId: d.accessKeyId, secretAccessKey: d.secretAccessKey });
    return this.stores[d.id]!;
  }

  private async listBackups(): Promise<string[]> {
    try {
      return (await fs.readdir(this.backupDir)).filter((f) => f.endsWith('.backup')).sort();
    } catch { return []; }
  }

  /** Reads the sync marker. Version 1 markers (single destination) count as "primary done". */
  private async readMarker(file: string): Promise<Record<string, any>> {
    try {
      const m = JSON.parse(await fs.readFile(path.join(this.backupDir, file + MARKER), 'utf8'));
      return m.destinations ? m.destinations : { primary: m };
    } catch { return {}; }
  }

  private async missingDestinations(file: string, dests: CloudDestination[]): Promise<CloudDestination[]> {
    const done = await this.readMarker(file);
    return dests.filter((d) => !done[d.id]);
  }

  async pending(): Promise<string[]> {
    const dests = this.config().destinations;
    const out: string[] = [];
    for (const f of await this.listBackups()) {
      if (dests.length ? (await this.missingDestinations(f, dests)).length : !(await this.readMarker(f)).primary) out.push(f);
    }
    return out;
  }

  private async readState(): Promise<{ lastSyncAt: string | null; lastUploaded: string | null }> {
    try { return JSON.parse(await fs.readFile(path.join(this.backupDir, STATE_FILE), 'utf8')); } catch { return { lastSyncAt: null, lastUploaded: null }; }
  }

  async status(): Promise<CloudBackupStatus> {
    const c = this.config();
    const state = await this.readState();
    return {
      enabled: c.enabled, configured: c.enabled && c.problems.length === 0, problems: c.problems,
      bucket: c.bucket || undefined, region: c.region, destinations: c.destinations.map((d) => ({ id: d.id, bucket: d.bucket, region: d.region, endpoint: d.endpoint || null })), pending: await this.pending(),
      lastSyncAt: state.lastSyncAt, lastUploaded: state.lastUploaded,
      lastAttemptAt: this.lastAttemptAt, lastError: this.lastError, running: this.running,
    };
  }

  async syncPending(): Promise<SyncResult> {
    const c = this.config();
    if (!c.enabled || c.problems.length || this.running) return { uploaded: [], failed: null, pending: (await this.pending()).length };
    this.running = true;
    this.lastAttemptAt = new Date().toISOString();
    const uploaded: string[] = [];
    const downDestinations = new Set<string>();
    let failed: string | null = null;
    const tmpDir = path.join(this.backupDir, 'tmp');
    try {
      const key = parseBackupKey(this.env.BACKUP_ENCRYPTION_KEY);
      await fs.mkdir(tmpDir, { recursive: true });
      for (const file of await this.pending()) {
        const src = path.join(this.backupDir, file);
        const enc = path.join(tmpDir, `${file}.enc`);
        try {
          const sha = await new Promise<string>((resolve, reject) => {
            const h = crypto.createHash('sha256');
            createReadStream(src).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
          });
          await encryptFile(src, enc, key);
          const encSize = (await fs.stat(enc)).size;
          const marker = await this.readMarker(file);
          for (const d of await this.missingDestinations(file, c.destinations)) {
            if (downDestinations.has(d.id)) continue; // already failing this run (offline / bad credentials): do not block the other destination
            try {
              const objectKey = `${d.prefix}${file}.enc`;
              const stored = await this.getStore(d).put(objectKey, enc, { 'plaintext-sha256': sha, 'source-file': file });
              if (stored !== encSize) throw new Error(`expected ${encSize} bytes, bucket has ${stored}`);
              marker[d.id] = { uploadedAt: new Date().toISOString(), key: objectKey, bytes: encSize, sha256: sha };
              await fs.writeFile(src + MARKER, JSON.stringify({ destinations: marker }), { mode: 0o600 });
            } catch (e: any) {
              downDestinations.add(d.id);
              failed = `${file} (${d.id}): ${e?.message || e}`;
              this.lastError = failed;
            }
          }
          if (downDestinations.size >= c.destinations.length) break; // every destination is unreachable: retry next run
          if ((await this.missingDestinations(file, c.destinations)).length) continue; // one destination still owed; keep going with the others
          await fs.writeFile(path.join(this.backupDir, STATE_FILE), JSON.stringify({ lastSyncAt: new Date().toISOString(), lastUploaded: file }));
          uploaded.push(file);
          if (!failed) this.lastError = null;
        } catch (e: any) {
          failed = `${file}: ${e?.message || e}`;
          this.lastError = failed; // typically "no internet"; the same files are retried next run
          break;
        } finally {
          await fs.rm(enc, { force: true });
        }
      }
    } catch (e: any) {
      failed = e?.message || String(e);
      this.lastError = failed;
    } finally {
      this.running = false;
    }
    return { uploaded, failed, pending: (await this.pending()).length };
  }
}

export const cloudBackupService = new CloudBackupService();
