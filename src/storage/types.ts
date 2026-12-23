/**
 * Storage contract.
 *
 * Large files never touch Postgres. Everything is addressed by an opaque key
 * shaped `users/{userId}/projects/{projectId}/videos/{name}` so a driver swap
 * (local disk → S3 → R2 → GCS) needs no changes anywhere else.
 */
import { PassThrough, type Readable } from 'node:stream';

export interface StoredObject {
  key: string;
  sizeBytes: number;
  contentType: string;
  lastModified: Date;
}

export interface SignedUrl {
  url: string;
  expiresAt: Date;
}

export interface StorageService {
  readonly driver: 'local' | 's3';

  /** Write a stream to `key`, returning its final size. */
  putStream(key: string, stream: Readable, contentType: string): Promise<StoredObject>;
  putBuffer(key: string, data: Buffer, contentType: string): Promise<StoredObject>;
  /** Copy a file already on local disk into storage (used after ffmpeg output). */
  putFile(key: string, filePath: string, contentType: string): Promise<StoredObject>;

  getStream(key: string, range?: { start: number; end: number }): Promise<Readable>;
  getBuffer(key: string): Promise<Buffer>;
  head(key: string): Promise<StoredObject | null>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  deletePrefix(prefix: string): Promise<number>;
  list(prefix: string): Promise<StoredObject[]>;

  /**
   * A time-limited URL the browser can hit directly. The local driver signs a
   * token that its own route handler verifies; S3 returns a presigned URL.
   */
  getSignedUrl(key: string, expiresInSec?: number): Promise<SignedUrl>;

  /**
   * Materialise an object as a local file path so ffmpeg can read it. Returns a
   * cleanup function; for the local driver this is a no-op returning the real
   * path, so no copy happens.
   */
  toLocalPath(key: string): Promise<{ path: string; cleanup: () => Promise<void> }>;

  /** Total bytes stored under a prefix — powers the storage meter. */
  usage(prefix: string): Promise<number>;
}

/**
 * Wrap a stream so the bytes flowing through it are counted.
 *
 * Upload backends do not reliably report the size they stored — S3's
 * multipart upload returns none — and asking afterwards means a follow-up
 * request that can fail. Since the byte count is recorded as the object's
 * size and charged against the user's quota, counting in transit is the only
 * way it can never come back as zero.
 */
export function createByteCounter(source: Readable): {
  stream: Readable;
  size: () => number;
} {
  let bytes = 0;
  const counter = new PassThrough();
  counter.on('data', (chunk: Buffer) => {
    bytes += chunk.length;
  });
  // Propagate a source failure so the upload aborts rather than truncating.
  source.on('error', (err) => counter.destroy(err));
  source.pipe(counter);

  return { stream: counter, size: () => bytes };
}

export class StorageError extends Error {
  constructor(message: string, readonly code: string = 'storage_error') {
    super(message);
    this.name = 'StorageError';
  }
}

export class ObjectNotFoundError extends StorageError {
  constructor(key: string) {
    super(`Object not found: ${key}`, 'not_found');
    this.name = 'ObjectNotFoundError';
  }
}

// ---------------------------------------------------------------------------
// Key builders — the single source of truth for the storage layout.
// ---------------------------------------------------------------------------

/**
 * Strip anything that could escape the intended prefix.
 *
 * Never returns an empty string: a segment that sanitises away entirely would
 * collapse `a/{segment}/b` into `a//b`, and an empty *trailing* segment would
 * turn a file key into a directory key.
 */
export function sanitizeSegment(segment: string): string {
  const cleaned = segment
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^\.+/, '_')
    .slice(0, 128);
  return cleaned || '_';
}

/**
 * Normalise a prefix so it can only ever match at a path boundary.
 *
 * S3's `Prefix` is a plain string match, so deleting `users/u/projects/p`
 * would also delete `users/u/projects/p2/...`. The local driver treats the
 * same argument as a directory and does not. Forcing a trailing slash makes
 * both drivers mean the same thing — a directory — and removes the chance of
 * a prefix collision destroying an unrelated project.
 */
export function normalizePrefix(prefix: string): string {
  const trimmed = prefix.replace(/\/+$/, '');
  if (!trimmed) {
    // An empty prefix would address the entire bucket / storage root.
    throw new StorageError('A storage prefix cannot be empty', 'invalid_key');
  }
  return `${trimmed}/`;
}

export const storageKeys = {
  // --- Prefixes: address a whole subtree, always at a path boundary. -------
  userPrefix: (userId: string) => `users/${sanitizeSegment(userId)}/`,
  projectPrefix: (userId: string, projectId: string) =>
    `users/${sanitizeSegment(userId)}/projects/${sanitizeSegment(projectId)}/`,
  clipPrefix: (userId: string, projectId: string, clipId: string) =>
    `users/${sanitizeSegment(userId)}/projects/${sanitizeSegment(projectId)}/clips/${sanitizeSegment(clipId)}/`,
  renderPrefix: (userId: string, projectId: string, renderId: string) =>
    `users/${sanitizeSegment(userId)}/projects/${sanitizeSegment(projectId)}/renders/${sanitizeSegment(renderId)}/`,

  // --- Object keys: address a single file. --------------------------------
  video: (userId: string, projectId: string, filename: string) =>
    `users/${sanitizeSegment(userId)}/projects/${sanitizeSegment(projectId)}/videos/${sanitizeSegment(filename)}`,
  audio: (userId: string, projectId: string, filename: string) =>
    `users/${sanitizeSegment(userId)}/projects/${sanitizeSegment(projectId)}/videos/${sanitizeSegment(filename)}`,
  clip: (userId: string, projectId: string, clipId: string, filename: string) =>
    `users/${sanitizeSegment(userId)}/projects/${sanitizeSegment(projectId)}/clips/${sanitizeSegment(clipId)}/${sanitizeSegment(filename)}`,
  render: (userId: string, projectId: string, renderId: string, filename: string) =>
    `users/${sanitizeSegment(userId)}/projects/${sanitizeSegment(projectId)}/renders/${sanitizeSegment(renderId)}/${sanitizeSegment(filename)}`,
  thumbnail: (userId: string, projectId: string, filename: string) =>
    `users/${sanitizeSegment(userId)}/projects/${sanitizeSegment(projectId)}/thumbnails/${sanitizeSegment(filename)}`,
  brandAsset: (userId: string, filename: string) =>
    `users/${sanitizeSegment(userId)}/brand/${sanitizeSegment(filename)}`,
  /** The library's footage, pictures and sounds (services/media.ts). */
  media: (userId: string, mediaId: string, filename: string) =>
    `users/${sanitizeSegment(userId)}/media/${sanitizeSegment(mediaId)}/${sanitizeSegment(filename)}`,
  mediaPrefix: (userId: string, mediaId: string) => `users/${sanitizeSegment(userId)}/media/${sanitizeSegment(mediaId)}/`,
  music: (userId: string, filename: string) =>
    `users/${sanitizeSegment(userId)}/music/${sanitizeSegment(filename)}`,
};

/**
 * Does `key` belong to `userId`? Enforced on every signed-URL issue.
 *
 * Matching on the boundary matters: without the trailing slash, user `u1`
 * would be granted access to user `u10`'s objects.
 */
export function keyBelongsToUser(key: string, userId: string): boolean {
  return key.startsWith(storageKeys.userPrefix(userId));
}
