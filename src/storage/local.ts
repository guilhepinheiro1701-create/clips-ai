/**
 * Local filesystem storage driver.
 *
 * The default, and what makes the app runnable with zero cloud setup. Keys map
 * onto paths under STORAGE_LOCAL_DIR, and every resolved path is checked to be
 * inside that root — a key containing `../` cannot escape it.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, writeFile, copyFile, unlink } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '@/lib/env';
import {
  ObjectNotFoundError,
  StorageError,
  normalizePrefix,
  type SignedUrl,
  type StorageService,
  type StoredObject,
} from './types';

export class LocalStorage implements StorageService {
  readonly driver = 'local' as const;
  private readonly root: string;

  constructor(root?: string) {
    this.root = path.resolve(root ?? env.STORAGE_LOCAL_DIR);
  }

  /** Resolve a key to an absolute path, refusing anything outside the root. */
  private resolve(key: string): string {
    if (!key || key.includes('\0')) throw new StorageError('Invalid storage key', 'invalid_key');
    const full = path.resolve(this.root, key);
    const rel = path.relative(this.root, full);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new StorageError(`Storage key escapes the storage root: ${key}`, 'invalid_key');
    }
    // `path.relative(root, root)` is the empty string, which passes the check
    // above. Without this guard a key of "." or "/" would address the storage
    // root itself — and `deletePrefix(".")` would erase every user's data.
    if (rel === '') {
      throw new StorageError(`Storage key addresses the storage root: ${key}`, 'invalid_key');
    }
    return full;
  }

  /**
   * Move a finished temp file onto its final key.
   *
   * `rename` is atomic within a filesystem, so a reader never observes a
   * half-written object — and it does not re-copy the bytes, which matters
   * when the object is a multi-gigabyte upload. The fallback covers the rare
   * cases where rename cannot be used (a different device, or Windows holding
   * the destination open).
   */
  private async commit(tmp: string, full: string): Promise<void> {
    try {
      await rename(tmp, full);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EXDEV' && code !== 'EPERM' && code !== 'EACCES') throw err;
      await copyFile(tmp, full);
      await unlink(tmp).catch(() => {});
    }
  }

  /** A temp path next to the destination, so `rename` stays within one device. */
  private tempPathFor(full: string): string {
    return `${full}.part-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  private async ensureDir(filePath: string) {
    await mkdir(path.dirname(filePath), { recursive: true });
  }

  async putStream(key: string, stream: Readable, contentType: string): Promise<StoredObject> {
    const full = this.resolve(key);
    await this.ensureDir(full);
    // Write to a temp file first, then rename it into place: a failed or
    // aborted upload never leaves a half-written object at the real key, and a
    // concurrent reader never sees a partial file.
    const tmp = this.tempPathFor(full);
    try {
      await pipeline(stream, createWriteStream(tmp));
      await this.commit(tmp, full);
    } finally {
      // A successful commit already moved the file; this only cleans up after
      // a failure.
      await rm(tmp, { force: true }).catch(() => {});
    }
    const s = await stat(full);
    return { key, sizeBytes: s.size, contentType, lastModified: s.mtime };
  }

  async putBuffer(key: string, data: Buffer, contentType: string): Promise<StoredObject> {
    const full = this.resolve(key);
    await this.ensureDir(full);
    const tmp = this.tempPathFor(full);
    try {
      await writeFile(tmp, data);
      await this.commit(tmp, full);
    } finally {
      await rm(tmp, { force: true }).catch(() => {});
    }
    const s = await stat(full);
    return { key, sizeBytes: s.size, contentType, lastModified: s.mtime };
  }

  async putFile(key: string, filePath: string, contentType: string): Promise<StoredObject> {
    const full = this.resolve(key);
    await this.ensureDir(full);
    // Copying straight onto the destination would let a reader — the video
    // player, say — pick up a render while it is still being written.
    const tmp = this.tempPathFor(full);
    try {
      await copyFile(filePath, tmp);
      await this.commit(tmp, full);
    } finally {
      await rm(tmp, { force: true }).catch(() => {});
    }
    const s = await stat(full);
    return { key, sizeBytes: s.size, contentType, lastModified: s.mtime };
  }

  async getStream(key: string, range?: { start: number; end: number }): Promise<Readable> {
    const full = this.resolve(key);
    if (!(await this.exists(key))) throw new ObjectNotFoundError(key);
    return createReadStream(full, range ? { start: range.start, end: range.end } : undefined);
  }

  async getBuffer(key: string): Promise<Buffer> {
    const { readFile } = await import('node:fs/promises');
    try {
      return await readFile(this.resolve(key));
    } catch {
      throw new ObjectNotFoundError(key);
    }
  }

  async head(key: string): Promise<StoredObject | null> {
    try {
      const s = await stat(this.resolve(key));
      if (!s.isFile()) return null;
      return { key, sizeBytes: s.size, contentType: guessContentType(key), lastModified: s.mtime };
    } catch {
      return null;
    }
  }

  async exists(key: string): Promise<boolean> {
    return (await this.head(key)) !== null;
  }

  async delete(key: string): Promise<void> {
    await rm(this.resolve(key), { force: true });
  }

  async deletePrefix(prefix: string): Promise<number> {
    // Normalising first means this can only ever address a whole directory,
    // and never the storage root.
    const normalized = normalizePrefix(prefix);
    const items = await this.list(normalized);
    await rm(this.resolve(normalized), { recursive: true, force: true });
    return items.length;
  }

  async list(prefix: string): Promise<StoredObject[]> {
    const base = this.resolve(normalizePrefix(prefix));
    const out: StoredObject[] = [];

    const walk = async (dir: string) => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile() && !isTempName(entry.name)) {
          const s = await stat(full);
          out.push({
            key: path.relative(this.root, full).split(path.sep).join('/'),
            sizeBytes: s.size,
            contentType: guessContentType(entry.name),
            lastModified: s.mtime,
          });
        }
      }
    };

    await walk(base);
    return out;
  }

  async usage(prefix: string): Promise<number> {
    const items = await this.list(prefix);
    return items.reduce((sum, i) => sum + i.sizeBytes, 0);
  }

  async getSignedUrl(key: string, expiresInSec = 3600): Promise<SignedUrl> {
    const expires = Date.now() + expiresInSec * 1000;
    const signature = signKey(key, expires);
    const url = `/api/files/${encodeKeyForUrl(key)}?expires=${expires}&signature=${signature}`;
    return { url, expiresAt: new Date(expires) };
  }

  async toLocalPath(key: string): Promise<{ path: string; cleanup: () => Promise<void> }> {
    const full = this.resolve(key);
    if (!(await this.exists(key))) throw new ObjectNotFoundError(key);
    // Already on disk — hand back the real path, no copy.
    return { path: full, cleanup: async () => {} };
  }

  /**
   * Delete abandoned partial uploads.
   *
   * A process killed mid-upload leaves its temp file behind. `list` skips
   * those files by design, so they are invisible to the storage meter and
   * nothing else would ever remove them — a multi-gigabyte leak the user
   * cannot see. Run at worker startup, well after any live upload could have
   * started.
   */
  async sweepTempFiles(olderThanMs = 6 * 60 * 60 * 1000): Promise<{ files: number; bytes: number }> {
    const cutoff = Date.now() - olderThanMs;
    let files = 0;
    let bytes = 0;

    const walk = async (dir: string) => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile() && isTempName(entry.name)) {
          try {
            const s = await stat(full);
            if (s.mtimeMs > cutoff) continue; // possibly a live upload
            bytes += s.size;
            files++;
            await rm(full, { force: true });
          } catch {
            // Another worker got there first.
          }
        }
      }
    };

    await walk(this.root);
    return { files, bytes };
  }
}

/** Temp files written by `putStream`/`putFile`/`putBuffer` before commit. */
function isTempName(name: string): boolean {
  return name.includes('.part-');
}

// ---------------------------------------------------------------------------
// Signed local URLs
// ---------------------------------------------------------------------------

export function signKey(key: string, expiresAtMs: number): string {
  return createHmac('sha256', env.AUTH_SECRET).update(`${key}:${expiresAtMs}`).digest('hex');
}

export function verifyKeySignature(key: string, expiresAtMs: number, signature: string): boolean {
  if (!Number.isFinite(expiresAtMs) || expiresAtMs < Date.now()) return false;
  const expected = signKey(key, expiresAtMs);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function encodeKeyForUrl(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/');
}

const CONTENT_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.m4v': 'video/x-m4v',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ass': 'text/plain',
  '.srt': 'text/plain',
  '.vtt': 'text/vtt',
  '.json': 'application/json',
};

export function guessContentType(name: string): string {
  return CONTENT_TYPES[path.extname(name).toLowerCase()] ?? 'application/octet-stream';
}
