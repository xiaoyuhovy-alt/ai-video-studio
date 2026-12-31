import fs from 'node:fs';
import path from 'node:path';
import { STORAGE_DIR } from '../config.js';

/**
 * StorageProvider abstraction so Phase 1-4 can run on local disk
 * and later swap cleanly to S3 / MinIO / OSS without touching routes.
 */
export interface StorageProvider {
  saveFromPath(tmpFilePath: string, storageKey: string): Promise<void>;
  getAbsolutePath(storageKey: string): string;
  exists(storageKey: string): boolean;
  delete(storageKey: string): Promise<void>;
}

export class LocalDiskStorage implements StorageProvider {
  private readonly baseDir: string;

  constructor(baseDir: string = STORAGE_DIR) {
    this.baseDir = path.resolve(baseDir);
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  getAbsolutePath(storageKey: string): string {
    const normalized = storageKey.replace(/^[/\\]+/, '');
    const full = path.resolve(this.baseDir, normalized);
    if (!full.startsWith(this.baseDir)) {
      throw new Error('Invalid storage key path traversal');
    }
    return full;
  }

  async saveFromPath(tmpFilePath: string, storageKey: string): Promise<void> {
    const dest = this.getAbsolutePath(storageKey);
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    try {
      await fs.promises.rename(tmpFilePath, dest);
    } catch {
      // Cross-device fallback
      await fs.promises.copyFile(tmpFilePath, dest);
      await fs.promises.unlink(tmpFilePath).catch(() => {});
    }
  }

  exists(storageKey: string): boolean {
    return fs.existsSync(this.getAbsolutePath(storageKey));
  }

  async delete(storageKey: string): Promise<void> {
    const full = this.getAbsolutePath(storageKey);
    await fs.promises.unlink(full).catch(() => {});
  }
}

export const storage: StorageProvider = new LocalDiskStorage();
