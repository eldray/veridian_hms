import { PrismaClient, AuditAction } from '@prisma/client';
import { IBackupResult, IBackupListResponse } from './BackupTypes';
import { appendAuditLog } from '../../services/auditChain';
import fs from 'fs/promises';
import path from 'path';

export class BackupRepository {
  private prisma: PrismaClient;
  private backupDir: string;
  // Keep the newest N backups (default 14 days of nightly backups). A hospital backup is several hundred MB,
  // so 50 would fill the disk. Override with BACKUP_KEEP.
  private maxBackups: number = Math.max(3, Number(process.env.BACKUP_KEEP) || 14);

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
    this.backupDir = path.join(process.cwd(), 'backups');
  }

  async ensureBackupDir(): Promise<void> {
    try { 
      await fs.access(this.backupDir);
    } catch {
      await fs.mkdir(this.backupDir, { recursive: true });
    }
  }

  private resolveInBackupDir(filename: string): string {
    const filePath = path.join(this.backupDir, filename);
    if (!filePath.startsWith(this.backupDir + path.sep)) {
      throw new Error('Invalid backup filename');
    }
    return filePath;
  }

  async getBackupList(page: number = 1, limit: number = 50): Promise<{ backups: IBackupListResponse[]; total: number }> {
    try {
      const files = await fs.readdir(this.backupDir);
      const backups: IBackupListResponse[] = [];

      for (const file of files) {
        // ✅ FIXED: Accept both .backup (custom format) and .sql (plain text)
        if (file.endsWith('.backup') || file.endsWith('.sql')) {
          const filePath = path.join(this.backupDir, file);
          const stats = await fs.stat(filePath);
          backups.push({
            filename: file,
            size: stats.size,
            createdAt: stats.birthtime,
            modifiedAt: stats.mtime
          });
        }
      }

      const sortedBackups = backups.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      const total = sortedBackups.length;
      const start = (page - 1) * limit;
      const paginatedBackups = sortedBackups.slice(start, start + limit);

      return { backups: paginatedBackups, total };
    } catch (error: any) {
      // A first-run installation has no backup directory yet; treat that as
      // an empty list. Permission and I/O failures must reach the UI as errors
      // instead of falsely reporting that every backup has disappeared.
      if (error?.code === 'ENOENT') return { backups: [], total: 0 };
      console.error('Error reading backup directory:', error);
      throw new Error('Unable to read the backup directory');
    }
  }

  async deleteBackupFile(filename: string): Promise<void> {
    const filePath = this.resolveInBackupDir(filename);
    await fs.access(filePath);
    await fs.unlink(filePath);
    // Sidecar written by createBackup; without this the checksums outlive their dump.
    await fs.unlink(`${filePath}.sha256`).catch(() => undefined);
    await fs.unlink(`${filePath}.cloud.json`).catch(() => undefined);
  }

  async deleteUploadedFile(filePath: string): Promise<void> {
    try {
      await fs.access(filePath);
      await fs.unlink(filePath);
    } catch (error) {
      console.warn(`Could not delete uploaded file: ${filePath}`);
    }
  }

  async saveBackupResult(result: IBackupResult, userId: string | null): Promise<void> {
    if (!userId) { console.log(`Scheduled backup created: ${result.filename}`); return; } // automatic runs have no signed-in user
    try {
      await appendAuditLog(this.prisma, {
        entityType: 'Backup',
        entityId: result.filename,
        action: 'create' as AuditAction, // ✅ Safely cast to Prisma Enum
        performedById: userId,
        metadata: { filename: result.filename, size: result.size, path: result.path, timestamp: result.createdAt }
      });
    } catch (error) {
      console.error('Failed to log backup to audit trail:', error);
    }
  }

  async logRestoreOperation(filename: string, userId: string, success: boolean, errorMessage?: string): Promise<void> {
    try {
      await appendAuditLog(this.prisma, {
        entityType: 'Backup',
        entityId: filename,
        action: (success ? 'update' : 'create') as AuditAction,
        performedById: userId,
        metadata: { filename, success, errorMessage, timestamp: new Date().toISOString() }
      });
    } catch (error) {
      console.error('Failed to log restore operation:', error);
    }
  }

  async getBackupFilePath(filename: string): Promise<string> {
    const decodedFilename = decodeURIComponent(filename);
    const filePath = this.resolveInBackupDir(decodedFilename);
    try {
      await fs.access(filePath);
      return filePath;
    } catch (error) {
      throw new Error(`Backup file '${decodedFilename}' not found`);
    }
  }

  async backupExists(filename: string): Promise<boolean> {
    try {
      const filePath = this.resolveInBackupDir(decodeURIComponent(filename));
      await fs.access(filePath);
      return true;
    } catch { return false; }
  }

  async cleanupOldBackups(): Promise<void> {
    try {
      const files = await fs.readdir(this.backupDir);
      const backupFiles = files.filter(file => file.endsWith('.backup') || file.endsWith('.sql'));
      
      if (backupFiles.length > this.maxBackups) {
        const backupsWithStats = await Promise.all(
          backupFiles.map(async (file) => {
            const stats = await fs.stat(path.join(this.backupDir, file));
            return { filename: file, birthtime: stats.birthtime };
          })
        );
        
        backupsWithStats.sort((a, b) => a.birthtime.getTime() - b.birthtime.getTime());
        const toDelete = backupsWithStats.slice(0, backupFiles.length - this.maxBackups);
        
        for (const backup of toDelete) {
          await this.deleteBackupFile(backup.filename);
        }
      }
    } catch (error) {
      console.error('Error during backup cleanup:', error);
    }
  }

  /** Modified time of the newest backup file, or null when there is none. */
  async getLatestBackupTime(): Promise<Date | null> {
    try {
      const files = (await fs.readdir(this.backupDir)).filter(f => f.endsWith('.backup') || f.endsWith('.sql'));
      let latest: Date | null = null;
      for (const f of files) {
        const m = (await fs.stat(path.join(this.backupDir, f))).mtime;
        if (!latest || m > latest) latest = m;
      }
      return latest;
    } catch { return null; }
  }

  async getTotalBackupSize(): Promise<number> {
    try {
      const files = await fs.readdir(this.backupDir);
      let totalSize = 0;
      for (const file of files) {
        if (file.endsWith('.backup') || file.endsWith('.sql')) {
          const stats = await fs.stat(path.join(this.backupDir, file));
          totalSize += stats.size;
        }
      }
      return totalSize;
    } catch (error: any) {
      if (error?.code === 'ENOENT') return 0;
      console.error('Error calculating backup storage size:', error);
      throw new Error('Unable to calculate backup storage size');
    }
  }
}