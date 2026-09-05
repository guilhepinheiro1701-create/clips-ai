/**
 * Storage tests.
 *
 * This is the layer that holds every byte a user owns, so the cases that
 * matter are the destructive ones: can a prefix delete more than it should,
 * can a key escape the root, can a reader see a half-written file, and do the
 * two drivers actually mean the same thing by the same arguments.
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, readdir, rm, stat, writeFile, utimes } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { Readable } from 'node:stream';
import path from 'node:path';
import os from 'node:os';
import { LocalStorage } from '@/storage/local';
import {
  StorageError,
  keyBelongsToUser,
  normalizePrefix,
  sanitizeSegment,
  storageKeys,
} from '@/storage/types';

let root: string;
let storage: LocalStorage;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'clipforge-storage-'));
  storage = new LocalStorage(root);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true }).catch(() => {});
});

const put = (key: string, body = 'x') => storage.putBuffer(key, Buffer.from(body), 'text/plain');

// ---------------------------------------------------------------------------
// Key builders
// ---------------------------------------------------------------------------

describe('sanitizeSegment', () => {
  it('strips characters that could escape a prefix', () => {
    expect(sanitizeSegment('../../etc/passwd')).not.toContain('/');
    expect(sanitizeSegment('../../etc/passwd')).not.toContain('..');
  });

  it('never returns an empty string', () => {
    // An empty segment would collapse `a/{seg}/b` into `a//b`, or silently
    // turn a file key into a directory key.
    for (const input of ['', '///', '...', '..', '   ']) {
      const out = sanitizeSegment(input);
      expect(out, `sanitizeSegment(${JSON.stringify(input)})`).not.toBe('');
      expect(out).not.toContain('/');
    }
  });

  it('bounds the length', () => {
    expect(sanitizeSegment('a'.repeat(500)).length).toBeLessThanOrEqual(128);
  });

  it('leaves ordinary ids untouched', () => {
    expect(sanitizeSegment('cmtnie0x0000g7dpbgxuc7p1g')).toBe('cmtnie0x0000g7dpbgxuc7p1g');
  });
});

describe('normalizePrefix', () => {
  it('forces a trailing slash so a prefix matches only at a path boundary', () => {
    expect(normalizePrefix('users/u1/projects/p1')).toBe('users/u1/projects/p1/');
    expect(normalizePrefix('users/u1/projects/p1/')).toBe('users/u1/projects/p1/');
    expect(normalizePrefix('users/u1/projects/p1///')).toBe('users/u1/projects/p1/');
  });

  it('refuses an empty prefix, which would address everything', () => {
    expect(() => normalizePrefix('')).toThrow(StorageError);
    expect(() => normalizePrefix('/')).toThrow(StorageError);
    expect(() => normalizePrefix('///')).toThrow(StorageError);
  });
});

describe('storageKeys', () => {
  it('ends every prefix at a path boundary', () => {
    expect(storageKeys.userPrefix('u1').endsWith('/')).toBe(true);
    expect(storageKeys.projectPrefix('u1', 'p1').endsWith('/')).toBe(true);
    expect(storageKeys.clipPrefix('u1', 'p1', 'c1').endsWith('/')).toBe(true);
  });

  it('keeps object keys free of a trailing slash', () => {
    expect(storageKeys.video('u1', 'p1', 'a.mp4').endsWith('/')).toBe(false);
    expect(storageKeys.clip('u1', 'p1', 'c1', 'thumb.jpg')).toBe(
      'users/u1/projects/p1/clips/c1/thumb.jpg',
    );
  });

  it('confines every key to the owning user', () => {
    for (const key of [
      storageKeys.video('u1', 'p1', 'a.mp4'),
      storageKeys.clip('u1', 'p1', 'c1', 'b.jpg'),
      storageKeys.render('u1', 'p1', 'r1', 'c.mp4'),
      storageKeys.thumbnail('u1', 'p1', 'd.jpg'),
      storageKeys.brandAsset('u1', 'logo.png'),
    ]) {
      expect(keyBelongsToUser(key, 'u1'), key).toBe(true);
      expect(keyBelongsToUser(key, 'u2'), key).toBe(false);
    }
  });
});

describe('keyBelongsToUser', () => {
  it('does not let one user id match another that starts with it', () => {
    // Without a boundary match, user "u1" would be handed user "u10"'s files.
    const key = storageKeys.video('u10', 'p1', 'a.mp4');
    expect(keyBelongsToUser(key, 'u10')).toBe(true);
    expect(keyBelongsToUser(key, 'u1')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Path safety
// ---------------------------------------------------------------------------

describe('path safety', () => {
  it('refuses a key that escapes the storage root', async () => {
    await expect(put('../escaped.txt')).rejects.toThrow(/escapes the storage root/);
    await expect(put('users/../../escaped.txt')).rejects.toThrow(/escapes the storage root/);
  });

  it('refuses a key that addresses the storage root itself', async () => {
    // `path.relative(root, root)` is "", which passes a naive containment
    // check — and `deletePrefix(".")` would then erase everything.
    for (const key of ['.', './', 'users/..']) {
      await expect(storage.deletePrefix(key), key).rejects.toThrow(StorageError);
    }
  });

  it('leaves the storage root intact after a rejected delete', async () => {
    await put('users/u1/projects/p1/videos/a.mp4', 'data');
    await storage.deletePrefix('.').catch(() => {});
    expect(existsSync(path.join(root, 'users/u1/projects/p1/videos/a.mp4'))).toBe(true);
  });

  it('refuses a key containing a null byte', async () => {
    await expect(put('users/u1/a\0b.mp4')).rejects.toThrow(StorageError);
  });
});

// ---------------------------------------------------------------------------
// Prefix deletion
// ---------------------------------------------------------------------------

describe('deletePrefix', () => {
  it('removes everything under the prefix', async () => {
    await put('users/u1/projects/p1/videos/a.mp4');
    await put('users/u1/projects/p1/clips/c1/thumb.jpg');
    const removed = await storage.deletePrefix(storageKeys.projectPrefix('u1', 'p1'));
    expect(removed).toBe(2);
    expect(await storage.exists('users/u1/projects/p1/videos/a.mp4')).toBe(false);
  });

  it('does not touch a sibling whose name merely starts with the prefix', async () => {
    // The bug this guards: deleting project "p1" also taking "p1extra".
    await put('users/u1/projects/p1/videos/a.mp4');
    await put('users/u1/projects/p1extra/videos/b.mp4');

    await storage.deletePrefix(storageKeys.projectPrefix('u1', 'p1'));

    expect(await storage.exists('users/u1/projects/p1/videos/a.mp4')).toBe(false);
    expect(await storage.exists('users/u1/projects/p1extra/videos/b.mp4')).toBe(true);
  });

  it('does not touch another user whose id starts with the same characters', async () => {
    await put('users/u1/projects/p1/videos/a.mp4');
    await put('users/u10/projects/p1/videos/b.mp4');

    await storage.deletePrefix(storageKeys.userPrefix('u1'));

    expect(await storage.exists('users/u1/projects/p1/videos/a.mp4')).toBe(false);
    expect(await storage.exists('users/u10/projects/p1/videos/b.mp4')).toBe(true);
  });

  it('is a no-op for a prefix that does not exist', async () => {
    await expect(storage.deletePrefix('users/nobody/')).resolves.toBe(0);
  });

  it('does not reach a clip\'s renders, which live in a separate subtree', async () => {
    // Rendered videos are stored under `renders/{renderJobId}/`, not under the
    // clip. Deleting a clip therefore has to remove both prefixes explicitly —
    // this asserts the layout that makes that necessary, so the requirement is
    // not quietly lost if the key builders change.
    const clipFile = storageKeys.clip('u1', 'p1', 'c1', 'thumb.jpg');
    const renderFile = storageKeys.render('u1', 'p1', 'r1', 'clip-9x16.mp4');
    await put(clipFile);
    await put(renderFile);

    await storage.deletePrefix(storageKeys.clipPrefix('u1', 'p1', 'c1'));

    expect(await storage.exists(clipFile)).toBe(false);
    expect(
      await storage.exists(renderFile),
      'renders are outside the clip prefix, so the delete route must remove them separately',
    ).toBe(true);

    // Which the route does, via the render prefix.
    await storage.deletePrefix(storageKeys.renderPrefix('u1', 'p1', 'r1'));
    expect(await storage.exists(renderFile)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

describe('atomic writes', () => {
  it('leaves no temp file behind after a successful write', async () => {
    await storage.putStream(
      'users/u1/projects/p1/videos/a.mp4',
      Readable.from([Buffer.alloc(1024, 7)]),
      'video/mp4',
    );
    const files = await readdir(path.join(root, 'users/u1/projects/p1/videos'));
    expect(files).toEqual(['a.mp4']);
  });

  it('writes no object at all when the stream fails', async () => {
    const failing = new Readable({
      read() {
        this.destroy(new Error('connection reset'));
      },
    });

    await expect(
      storage.putStream('users/u1/projects/p1/videos/a.mp4', failing, 'video/mp4'),
    ).rejects.toThrow();

    // Neither a partial object nor an orphaned temp file.
    expect(await storage.exists('users/u1/projects/p1/videos/a.mp4')).toBe(false);
    const files = await readdir(path.join(root, 'users/u1/projects/p1/videos')).catch(() => []);
    expect(files).toEqual([]);
  });

  it('never exposes a partially written object when overwriting', async () => {
    const key = 'users/u1/projects/p1/videos/a.mp4';
    await storage.putBuffer(key, Buffer.alloc(8, 1), 'video/mp4');

    // Overwrite with a much larger body; a reader must see either the old
    // object or the new one, never a truncated mix.
    const big = Buffer.alloc(2 * 1024 * 1024, 2);
    const write = storage.putBuffer(key, big, 'video/mp4');

    const sizes: number[] = [];
    for (let i = 0; i < 20; i++) {
      const head = await storage.head(key);
      if (head) sizes.push(head.sizeBytes);
    }
    await write;

    // Only the before and after sizes may ever be observed.
    for (const size of sizes) {
      expect([8, big.length]).toContain(size);
    }
    expect((await storage.head(key))!.sizeBytes).toBe(big.length);
  });

  it('reports the real size for every write method', async () => {
    const body = Buffer.alloc(4096, 3);
    const filePath = path.join(root, 'source.bin');
    await writeFile(filePath, body);

    const a = await storage.putBuffer('users/u1/projects/p1/videos/a.bin', body, 'application/octet-stream');
    const b = await storage.putFile('users/u1/projects/p1/videos/b.bin', filePath, 'application/octet-stream');
    const c = await storage.putStream(
      'users/u1/projects/p1/videos/c.bin',
      Readable.from([body]),
      'application/octet-stream',
    );

    for (const stored of [a, b, c]) expect(stored.sizeBytes).toBe(4096);
  });
});

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

describe('reads', () => {
  it('serves a byte range', async () => {
    await put('users/u1/projects/p1/videos/a.txt', 'abcdefghij');
    const stream = await storage.getStream('users/u1/projects/p1/videos/a.txt', { start: 2, end: 5 });
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks).toString()).toBe('cdef');
  });

  it('throws a typed error for a missing object', async () => {
    await expect(storage.getStream('users/u1/nope.txt')).rejects.toThrow(/not found/i);
    await expect(storage.toLocalPath('users/u1/nope.txt')).rejects.toThrow(/not found/i);
    expect(await storage.head('users/u1/nope.txt')).toBeNull();
    expect(await storage.exists('users/u1/nope.txt')).toBe(false);
  });

  it('reports a directory as absent rather than as an object', async () => {
    await put('users/u1/projects/p1/videos/a.txt');
    expect(await storage.head('users/u1/projects/p1/videos')).toBeNull();
  });

  it('hands back the real path without copying', async () => {
    const key = 'users/u1/projects/p1/videos/a.txt';
    await put(key, 'data');
    const { path: local, cleanup } = await storage.toLocalPath(key);
    expect(local).toBe(path.join(root, key));
    await cleanup();
    // Cleanup must not delete the stored object.
    expect(await storage.exists(key)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Listing and usage
// ---------------------------------------------------------------------------

describe('list and usage', () => {
  it('returns keys relative to the storage root, slash-separated', async () => {
    await put('users/u1/projects/p1/videos/a.txt', 'abc');
    const items = await storage.list(storageKeys.userPrefix('u1'));
    expect(items.map((i) => i.key)).toEqual(['users/u1/projects/p1/videos/a.txt']);
  });

  it('sums bytes under a prefix', async () => {
    await put('users/u1/projects/p1/videos/a.txt', 'a'.repeat(100));
    await put('users/u1/projects/p2/videos/b.txt', 'b'.repeat(50));
    await put('users/u2/projects/p1/videos/c.txt', 'c'.repeat(999));

    expect(await storage.usage(storageKeys.userPrefix('u1'))).toBe(150);
    expect(await storage.usage(storageKeys.projectPrefix('u1', 'p1'))).toBe(100);
  });

  it('returns zero for a prefix with nothing under it', async () => {
    expect(await storage.usage(storageKeys.userPrefix('ghost'))).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Abandoned uploads
// ---------------------------------------------------------------------------

describe('sweepTempFiles', () => {
  async function writeOrphan(name: string, ageMs: number, size = 5000) {
    const dir = path.join(root, 'users/u1/projects/p1/videos');
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, name);
    await writeFile(file, Buffer.alloc(size));
    const when = new Date(Date.now() - ageMs);
    await utimes(file, when, when);
    return file;
  }

  it('removes an abandoned partial upload', async () => {
    const orphan = await writeOrphan('big.mp4.part-999-123', 24 * 60 * 60 * 1000);
    const result = await storage.sweepTempFiles();
    expect(result.files).toBe(1);
    expect(result.bytes).toBe(5000);
    expect(existsSync(orphan)).toBe(false);
  });

  it('leaves a recent temp file alone — it may be a live upload', async () => {
    const fresh = await writeOrphan('live.mp4.part-1-2', 1000);
    const result = await storage.sweepTempFiles();
    expect(result.files).toBe(0);
    expect(existsSync(fresh)).toBe(true);
  });

  it('never touches real objects', async () => {
    await put('users/u1/projects/p1/videos/keep.mp4', 'important');
    await writeOrphan('gone.mp4.part-9-9', 24 * 60 * 60 * 1000);
    await storage.sweepTempFiles();
    expect(await storage.exists('users/u1/projects/p1/videos/keep.mp4')).toBe(true);
  });
});
