/**
 * Upload a video file as a learning example: the body is the file itself
 * (streamed to storage, never held in memory), with ?name= and ?label=. It is
 * transcribed and rated in the background like a link (services/learning.ts).
 */
import { Readable, Transform } from 'node:stream';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { errors } from '@/lib/errors';
import { json, route } from '@/lib/api';
import { getStorage } from '@/storage';
import { enqueueExample } from '@/services/learning';

export const runtime = 'nodejs';

/** Without UPLOAD_LIMIT_BYTES, 4 GB: enough for a long video's example. */
const DEFAULT_LIMIT = 4 * 1024 ** 3;

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const profile = await prisma.learningProfile.findFirst({ where: { id: params.id, userId: user.id } });
  if (!profile) throw errors.notFound('Learning preset');
  const url = new URL(req.url);
  const name = (url.searchParams.get('name') ?? 'video').replace(/[^\p{L}\p{N} ._-]+/gu, '').slice(0, 120) || 'video';
  const label = url.searchParams.get('label') === 'avoid' ? 'avoid' : 'want';
  const type = req.headers.get('content-type') ?? '';
  if (!/^(video|audio)\//.test(type)) throw errors.validation('Send a video or audio file.');
  if (!req.body) throw errors.validation('The file is empty.');

  const limit = env.UPLOAD_LIMIT_BYTES > 0 ? env.UPLOAD_LIMIT_BYTES : DEFAULT_LIMIT;
  let size = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _enc, done) {
      size += chunk.length;
      done(size > limit ? new Error('The file is larger than the upload limit.') : null, chunk);
    },
  });

  const example = await prisma.learningExample.create({
    data: { profileId: profile.id, type: 'file', label, title: name.replace(/\.[^.]+$/, ''), status: 'uploading' },
  });
  const ext = (name.match(/\.([a-z0-9]{2,5})$/i)?.[1] ?? 'mp4').toLowerCase();
  const key = `users/${user.id}/learning/${profile.id}/${example.id}.${ext}`;
  try {
    await getStorage().putStream(key, Readable.fromWeb(req.body as import('node:stream/web').ReadableStream).pipe(counter), type);
  } catch (err) {
    await prisma.learningExample.delete({ where: { id: example.id } }).catch(() => {});
    await getStorage().delete(key).catch(() => {});
    throw errors.validation((err as Error).message);
  }
  if (size === 0) {
    await prisma.learningExample.delete({ where: { id: example.id } });
    throw errors.validation('The file is empty.');
  }
  await prisma.learningExample.update({ where: { id: example.id }, data: { fileKey: key, status: 'pending' } });
  await prisma.learningProfile.update({ where: { id: profile.id }, data: { updatedAt: new Date() } });
  enqueueExample(example.id);
  return json({ example: { id: example.id } }, { status: 201 });
});
