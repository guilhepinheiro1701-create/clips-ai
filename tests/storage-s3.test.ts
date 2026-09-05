/**
 * S3 driver tests.
 *
 * Run against a fake client rather than a live bucket, because what needs
 * checking is the shape of the requests the driver sends: an unbounded
 * `Prefix` is what would let a delete take a sibling project with it, and that
 * is invisible unless you inspect the command.
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { Readable } from 'node:stream';
import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  HeadObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { S3Storage } from '@/storage/s3';
import { StorageError, createByteCounter, storageKeys } from '@/storage/types';

interface FakeObject {
  Key: string;
  Size: number;
}

/**
 * A minimal S3 stand-in. `ListObjectsV2` implements S3's real semantics — a
 * plain string prefix match — which is precisely the behaviour that makes an
 * unnormalised prefix dangerous.
 */
function fakeS3(objects: FakeObject[] = []) {
  const sent: Array<{ name: string; input: Record<string, unknown> }> = [];
  let deleteResponse: { Deleted?: Array<{ Key: string }>; Errors?: Array<{ Key: string; Code: string }> } | null = null;

  const client = {
    async send(command: unknown) {
      const name = (command as { constructor: { name: string } }).constructor.name;
      const input = (command as { input: Record<string, unknown> }).input;
      sent.push({ name, input });

      if (command instanceof ListObjectsV2Command) {
        const prefix = String(input.Prefix ?? '');
        return { Contents: objects.filter((o) => o.Key.startsWith(prefix)), IsTruncated: false };
      }
      if (command instanceof DeleteObjectsCommand) {
        const keys = (input.Delete as { Objects: Array<{ Key: string }> }).Objects.map((o) => o.Key);
        if (deleteResponse) return deleteResponse;
        for (const key of keys) {
          const i = objects.findIndex((o) => o.Key === key);
          if (i >= 0) objects.splice(i, 1);
        }
        return { Deleted: keys.map((Key) => ({ Key })) };
      }
      if (command instanceof HeadObjectCommand) {
        const found = objects.find((o) => o.Key === input.Key);
        if (!found) {
          const err = new Error('NotFound');
          err.name = 'NotFound';
          throw err;
        }
        return { ContentLength: found.Size, ContentType: 'video/mp4', LastModified: new Date() };
      }
      if (command instanceof PutObjectCommand) {
        // lib-storage sends a single PutObject for bodies below the part size,
        // and hands us a stream rather than a buffer.
        const body = input.Body;
        let size = 0;
        if (Buffer.isBuffer(body)) {
          size = body.length;
        } else if (body && typeof (body as Readable).pipe === 'function') {
          for await (const chunk of body as Readable) size += Buffer.from(chunk).length;
        }
        objects.push({ Key: String(input.Key), Size: size });
        return { ETag: '"fake"' };
      }
      return {};
    },
    config: { region: async () => 'us-east-1' },
    destroy() {},
  } as unknown as S3Client;

  return {
    client,
    objects,
    sent,
    listPrefixes: () => sent.filter((s) => s.name === 'ListObjectsV2Command').map((s) => String(s.input.Prefix)),
    setDeleteResponse(next: typeof deleteResponse) {
      deleteResponse = next;
    },
  };
}

let fake: ReturnType<typeof fakeS3>;
let storage: S3Storage;

beforeEach(() => {
  fake = fakeS3([
    { Key: 'users/u1/projects/p1/videos/a.mp4', Size: 100 },
    { Key: 'users/u1/projects/p1/clips/c1/thumb.jpg', Size: 10 },
    { Key: 'users/u1/projects/p1extra/videos/b.mp4', Size: 200 },
    { Key: 'users/u10/projects/p1/videos/c.mp4', Size: 300 },
  ]);
  storage = new S3Storage(fake.client, 'test-bucket');
});

describe('prefix handling', () => {
  it('always sends a boundary-terminated Prefix', async () => {
    await storage.list('users/u1/projects/p1');
    expect(fake.listPrefixes()).toEqual(['users/u1/projects/p1/']);
  });

  it('does not list a sibling whose name starts with the prefix', async () => {
    const items = await storage.list(storageKeys.projectPrefix('u1', 'p1'));
    const keys = items.map((i) => i.key);
    expect(keys).toContain('users/u1/projects/p1/videos/a.mp4');
    expect(keys).not.toContain('users/u1/projects/p1extra/videos/b.mp4');
  });

  it('does not delete a sibling project whose name starts with the prefix', async () => {
    // The bug: S3's Prefix is a plain string match, so "…/projects/p1" also
    // matches "…/projects/p1extra" and its objects would be destroyed.
    await storage.deletePrefix(storageKeys.projectPrefix('u1', 'p1'));

    const remaining = fake.objects.map((o) => o.Key);
    expect(remaining).toContain('users/u1/projects/p1extra/videos/b.mp4');
    expect(remaining).not.toContain('users/u1/projects/p1/videos/a.mp4');
  });

  it('does not delete another user whose id starts with the same characters', async () => {
    await storage.deletePrefix(storageKeys.userPrefix('u1'));
    expect(fake.objects.map((o) => o.Key)).toContain('users/u10/projects/p1/videos/c.mp4');
  });

  it('refuses an empty prefix, which would address the whole bucket', async () => {
    await expect(storage.list('')).rejects.toThrow(StorageError);
    await expect(storage.deletePrefix('/')).rejects.toThrow(StorageError);
  });

  it('sums usage only within the boundary', async () => {
    expect(await storage.usage(storageKeys.projectPrefix('u1', 'p1'))).toBe(110);
    expect(await storage.usage(storageKeys.userPrefix('u1'))).toBe(310);
  });
});

describe('deletePrefix error reporting', () => {
  it('raises when S3 reports per-key failures', async () => {
    // DeleteObjects returns 200 with an Errors array; swallowing it would
    // report a successful delete while the objects, and their billing, remain.
    fake.setDeleteResponse({
      Deleted: [{ Key: 'users/u1/projects/p1/videos/a.mp4' }],
      Errors: [{ Key: 'users/u1/projects/p1/clips/c1/thumb.jpg', Code: 'AccessDenied' }],
    });

    await expect(storage.deletePrefix(storageKeys.projectPrefix('u1', 'p1'))).rejects.toThrow(
      /Failed to delete 1 object/,
    );
  });

  it('returns the number actually deleted', async () => {
    const count = await storage.deletePrefix(storageKeys.projectPrefix('u1', 'p1'));
    expect(count).toBe(2);
  });

  it('is a no-op for a prefix with nothing under it', async () => {
    expect(await storage.deletePrefix('users/ghost/')).toBe(0);
  });
});

describe('byte counting', () => {
  it('reports the real byte count for a single-chunk stream', async () => {
    const counted = createByteCounter(Readable.from([Buffer.alloc(4096, 1)]));
    for await (const _ of counted.stream) { /* drain */ }
    expect(counted.size()).toBe(4096);
  });

  it('counts a multi-chunk stream correctly', async () => {
    const chunks = [Buffer.alloc(1000, 1), Buffer.alloc(2000, 2), Buffer.alloc(500, 3)];
    const counted = createByteCounter(Readable.from(chunks));
    for await (const _ of counted.stream) { /* drain */ }
    expect(counted.size()).toBe(3500);
  });

  it('reports zero for an empty stream rather than throwing', async () => {
    const counted = createByteCounter(Readable.from([]));
    for await (const _ of counted.stream) { /* drain */ }
    expect(counted.size()).toBe(0);
  });

  it('propagates a source failure so a truncated upload cannot be committed', async () => {
    const failing = new Readable({
      read() {
        this.destroy(new Error('connection reset'));
      },
    });
    const counted = createByteCounter(failing);
    await expect(
      (async () => {
        for await (const _ of counted.stream) { /* drain */ }
      })(),
    ).rejects.toThrow(/connection reset/);
  });
});

describe('putBuffer', () => {
  it('reports the buffer length', async () => {
    const stored = await storage.putBuffer('users/u1/brand/logo.png', Buffer.alloc(77), 'image/png');
    expect(stored.sizeBytes).toBe(77);
  });
});
