/**
 * S3-compatible storage driver (AWS S3, Cloudflare R2, MinIO, Backblaze B2...).
 *
 * Identical contract to the local driver. The one structural difference is
 * `toLocalPath`, which must download to a temp file for ffmpeg and hand back a
 * cleanup function the caller is expected to call.
 */
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import path from 'node:path';
import os from 'node:os';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl as presign } from '@aws-sdk/s3-request-presigner';
import { env } from '@/lib/env';
import {
  ObjectNotFoundError,
  StorageError,
  createByteCounter,
  normalizePrefix,
  type SignedUrl,
  type StorageService,
  type StoredObject,
} from './types';
import { guessContentType } from './local';

export class S3Storage implements StorageService {
  readonly driver = 's3' as const;
  private readonly client: S3Client;
  private readonly bucket: string;

  /** `client` is injectable so the driver can be tested without a live bucket. */
  constructor(client?: S3Client, bucket?: string) {
    if (client && bucket) {
      this.client = client;
      this.bucket = bucket;
      return;
    }
    if (!env.S3_BUCKET) {
      throw new StorageError('S3_BUCKET must be set when STORAGE_DRIVER=s3', 'misconfigured');
    }
    if (!env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
      throw new StorageError(
        'S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be set when STORAGE_DRIVER=s3',
        'misconfigured',
      );
    }

    this.bucket = env.S3_BUCKET;
    this.client = new S3Client({
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT || undefined,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      },
    });
  }

  async putStream(key: string, stream: Readable, contentType: string): Promise<StoredObject> {
    // Count in transit rather than asking afterwards: the multipart upload
    // reports no size, and a follow-up HEAD that failed would record the
    // object as 0 bytes — which is what the caller stores as the video's size
    // and charges against the user's quota.
    const counted = createByteCounter(stream);

    // Multipart upload so arbitrarily large videos stream without buffering.
    const upload = new Upload({
      client: this.client,
      params: { Bucket: this.bucket, Key: key, Body: counted.stream, ContentType: contentType },
      queueSize: 4,
      partSize: 8 * 1024 * 1024,
    });
    await upload.done();

    return { key, sizeBytes: counted.size(), contentType, lastModified: new Date() };
  }

  async putBuffer(key: string, data: Buffer, contentType: string): Promise<StoredObject> {
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: data, ContentType: contentType }),
    );
    return { key, sizeBytes: data.byteLength, contentType, lastModified: new Date() };
  }

  async putFile(key: string, filePath: string, contentType: string): Promise<StoredObject> {
    return this.putStream(key, createReadStream(filePath), contentType);
  }

  async getStream(key: string, range?: { start: number; end: number }): Promise<Readable> {
    try {
      const res = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Range: range ? `bytes=${range.start}-${range.end}` : undefined,
        }),
      );
      if (!res.Body) throw new ObjectNotFoundError(key);
      return res.Body as Readable;
    } catch (err) {
      if (isNotFound(err)) throw new ObjectNotFoundError(key);
      throw err;
    }
  }

  async getBuffer(key: string): Promise<Buffer> {
    const stream = await this.getStream(key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
  }

  async head(key: string): Promise<StoredObject | null> {
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return {
        key,
        sizeBytes: res.ContentLength ?? 0,
        contentType: res.ContentType ?? guessContentType(key),
        lastModified: res.LastModified ?? new Date(),
      };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async exists(key: string): Promise<boolean> {
    return (await this.head(key)) !== null;
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async deletePrefix(prefix: string): Promise<number> {
    const objects = await this.list(prefix);
    if (!objects.length) return 0;

    let deleted = 0;
    const failures: string[] = [];

    // DeleteObjects caps at 1000 keys per call.
    for (let i = 0; i < objects.length; i += 1000) {
      const batch = objects.slice(i, i + 1000);
      const res = await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: { Objects: batch.map((o) => ({ Key: o.key })) },
        }),
      );

      deleted += res.Deleted?.length ?? 0;
      // S3 reports per-key failures in the response body with a 200 status.
      // Ignoring them would report a successful delete while objects — and
      // the storage they bill for — remain.
      for (const error of res.Errors ?? []) {
        if (error.Key) failures.push(`${error.Key} (${error.Code ?? 'unknown'})`);
      }
    }

    if (failures.length) {
      throw new StorageError(
        `Failed to delete ${failures.length} object(s) under "${prefix}": ${failures.slice(0, 3).join(', ')}${failures.length > 3 ? '…' : ''}`,
        'delete_failed',
      );
    }

    return deleted;
  }

  async list(prefix: string): Promise<StoredObject[]> {
    // A raw string prefix would match a sibling whose name merely starts with
    // it — deleting project "p1" would take "p1extra" with it. Normalising to
    // a trailing slash confines the match to a path boundary, matching what
    // the local driver does.
    const normalized = normalizePrefix(prefix);
    const out: StoredObject[] = [];
    let token: string | undefined;
    do {
      const res = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: normalized, ContinuationToken: token }),
      );
      for (const obj of res.Contents ?? []) {
        if (!obj.Key) continue;
        out.push({
          key: obj.Key,
          sizeBytes: obj.Size ?? 0,
          contentType: guessContentType(obj.Key),
          lastModified: obj.LastModified ?? new Date(),
        });
      }
      token = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (token);
    return out;
  }

  async usage(prefix: string): Promise<number> {
    const items = await this.list(prefix);
    return items.reduce((sum, i) => sum + i.sizeBytes, 0);
  }

  async getSignedUrl(key: string, expiresInSec = 3600): Promise<SignedUrl> {
    if (env.S3_PUBLIC_URL) {
      return {
        url: `${env.S3_PUBLIC_URL.replace(/\/$/, '')}/${key}`,
        expiresAt: new Date(Date.now() + expiresInSec * 1000),
      };
    }
    const url = await presign(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: expiresInSec,
    });
    return { url, expiresAt: new Date(Date.now() + expiresInSec * 1000) };
  }

  async toLocalPath(key: string): Promise<{ path: string; cleanup: () => Promise<void> }> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-s3-'));
    const file = path.join(dir, path.basename(key) || 'object');
    const stream = await this.getStream(key);
    await pipeline(stream, createWriteStream(file));
    return { path: file, cleanup: async () => { await rm(dir, { recursive: true, force: true }).catch(() => {}); } };
  }
}

function isNotFound(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === 'NotFound' || e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404;
}
