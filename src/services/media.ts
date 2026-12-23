/**
 * The media library: footage, pictures and sounds to lay on clips.
 *
 * Whatever comes in, by link, upload or MCP, is read by ffprobe (or sharp) and
 * normalised once: H.264 no larger than 1080 lines, PNG or JPEG, AAC. After
 * that the browser preview and the render use the same file and nothing has to
 * be converted per clip. The work runs in the background, one at a time: this
 * is a home server that is also rendering.
 */
import { inPortuguese } from '@/lib/errors-pt';
import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { MediaAsset, Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { AppError, errors } from '@/lib/errors';
import { hostLimits } from '@/lib/limits';
import { filenameFromUrl, safeFetch } from '@/lib/url';
import { round } from '@/lib/utils';
import type { MediaInfo } from '@/lib/design/scene';
import { getStorage, storageKeys } from '@/storage';
import { encoderArgs, markHardwareFailed, pickEncoder } from '@/video/encoder';
import { detectSceneCuts, extractFrame, probeMedia, runFfmpeg } from '@/video/ffmpeg';
import { loadSharp } from '@/video/layer-art';
import { fetchRemoteMetadata, isSupportedPlatform, runYtDlp } from '@/video/ytdlp';

/** Footage to illustrate a clip, not a source to cut from: that is a project. */
const MAX_VIDEO_SEC = 20 * 60;
const MAX_BYTES = 2 * 1024 * 1024 * 1024;
/** The short side footage is kept at: a full-width panel needs no more. */
const SHORT_SIDE = 1080;

export interface MediaMeta {
  name?: string;
  note?: string;
  tags?: string[];
}

export interface MediaLink extends MediaMeta {
  url: string;
  /** Only this part of a longer video, seconds. */
  from?: number;
  to?: number;
  audioOnly?: boolean;
}

const cleanTags = (tags?: string[]) => [...new Set((tags ?? []).map((t) => t.trim().toLowerCase().slice(0, 40)).filter(Boolean))].slice(0, 20);

// --- The queue ----------------------------------------------------------------

/** What this process is working on; a "processing" row not in here was cut off by a restart. */
const active = new Map<string, Promise<void>>();
let tail: Promise<unknown> = Promise.resolve();

function enqueue(row: MediaAsset, work: (dir: string) => Promise<{ file: string; name?: string }>): Promise<void> {
  const job = tail.then(async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-media-'));
    try {
      const { file, name } = await work(dir);
      await ingest(row, file, dir, name);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The file could not be read.';
      await prisma.mediaAsset.update({ where: { id: row.id }, data: { status: 'failed', error: message.slice(0, 400) } }).catch(() => {});
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      active.delete(row.id);
    }
  });
  tail = job;
  active.set(row.id, job);
  return job;
}

/** Wait for an import, but not for ever: a caller over HTTP has its own limits. */
export async function settle(id: string, waitSec: number): Promise<void> {
  const job = active.get(id);
  if (!job || waitSec <= 0) return;
  await Promise.race([job, new Promise((r) => setTimeout(r, Math.min(waitSec, 90) * 1000))]);
}

async function newRow(userId: string, meta: MediaMeta, fallbackName: string, sourceUrl?: string) {
  return prisma.mediaAsset.create({
    data: {
      userId,
      name: (meta.name?.trim() || fallbackName).slice(0, 160),
      note: (meta.note ?? '').trim().slice(0, 1000),
      tags: cleanTags(meta.tags),
      sourceUrl: sourceUrl?.slice(0, 2048),
    },
  });
}

// --- Ways in ------------------------------------------------------------------

export async function importLink(userId: string, link: MediaLink): Promise<MediaAsset> {
  const { url, from, to } = link;
  if (from !== undefined && to !== undefined && to <= from) throw errors.validation('"to" must be after "from".');
  if (from !== undefined && to !== undefined && to - from > MAX_VIDEO_SEC) throw errors.validation('Take at most 20 minutes at a time.');
  const row = await newRow(userId, link, isSupportedPlatform(url) ? 'Imported media' : filenameFromUrl(url, 'media').replace(/\.\w+$/, ''), url);
  void enqueue(row, async (dir) => {
    if (!isSupportedPlatform(url)) return { file: await fetchFile(url, dir) };
    const info = await fetchRemoteMetadata(url);
    const length = Number(info.duration) || 0;
    const part = from !== undefined || to !== undefined;
    if (!part && !link.audioOnly && length > MAX_VIDEO_SEC) {
      throw new AppError('validation_error', `That video is ${Math.round(length / 60)} minutes long: give the part you need with from and to.`);
    }
    await runYtDlp(
      url,
      [
        ...(part ? ['--download-sections', `*${round(from ?? 0, 2)}-${to === undefined ? 'inf' : round(to, 2)}`, '--force-keyframes-at-cuts'] : []),
        ...(link.audioOnly
          ? ['-f', 'ba[ext=m4a]/ba/b']
          : ['-f', 'bv*[height<=1080][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=1080]/b', '--merge-output-format', 'mp4']),
        '-o', path.join(dir, 'in.%(ext)s'),
      ],
      { timeoutMs: 20 * 60 * 1000 },
    );
    const file = (await readdir(dir)).find((f) => f.startsWith('in.') && !f.endsWith('.part'));
    if (!file) throw new Error('Nothing was downloaded.');
    return { file: path.join(dir, file), name: link.name ? undefined : String(info.title ?? '').slice(0, 160) };
  });
  return row;
}

async function fetchFile(url: string, dir: string): Promise<string> {
  const res = await safeFetch(url, { headers: { accept: 'video/*,image/*,audio/*,*/*;q=0.5' } });
  if (!res.ok || !res.body) throw new Error(`That URL returned ${res.status}.`);
  const type = res.headers.get('content-type') ?? '';
  if (/text\/html/.test(type)) throw new Error('That link opens a page, not a file. Link the video, picture or sound itself.');
  const file = path.join(dir, 'in');
  await writeCapped(Readable.fromWeb(res.body as never), file);
  return file;
}

async function writeCapped(source: Readable, file: string): Promise<void> {
  const limit = Math.min(MAX_BYTES, hostLimits().maxUploadBytes);
  let bytes = 0;
  const cap = new Transform({
    transform(chunk: Buffer, _enc, done) {
      bytes += chunk.length;
      done(bytes > limit ? new AppError('file_too_large', 'That file is too large for the library.') : null, chunk);
    },
  });
  await pipeline(source, cap, createWriteStream(file));
  if (!bytes) throw errors.validation('The file was empty.');
}

/** An upload: the bytes are on disk before this returns, so the request can end. */
export async function importStream(userId: string, source: Readable, filename: string, meta: MediaMeta = {}): Promise<MediaAsset> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-upload-'));
  const file = path.join(dir, 'in');
  try {
    await writeCapped(source, file);
  } catch (err) {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
  const row = await newRow(userId, meta, path.basename(filename).replace(/\.\w{1,5}$/, '') || 'Upload');
  void enqueue(row, async () => ({ file })).finally(() => rm(dir, { recursive: true, force: true }).catch(() => {}));
  return row;
}

// --- Reading and normalising --------------------------------------------------

async function ingest(row: MediaAsset, file: string, dir: string, name?: string): Promise<void> {
  const done = async (out: string, ext: string, type: string, data: Prisma.MediaAssetUpdateInput) => {
    const key = storageKeys.media(row.userId, row.id, `media${ext}`);
    const stored = await getStorage().putFile(key, out, type);
    // Deleted while it was being read: leave nothing behind.
    const saved = await prisma.mediaAsset.updateMany({
      where: { id: row.id },
      data: { ...(data as Prisma.MediaAssetUpdateManyMutationInput), ...(name ? { name } : {}), storageKey: key, sizeBytes: BigInt(stored.sizeBytes), status: 'ready', error: null },
    });
    if (!saved.count) await getStorage().deletePrefix(storageKeys.mediaPrefix(row.userId, row.id)).catch(() => 0);
  };

  // A picture? sharp says so without guessing from the name.
  const sharp = await loadSharp();
  const meta = await sharp(file, { limitInputPixels: 150_000_000 }).metadata().catch(() => null);
  if (meta && (meta.pages ?? 1) === 1) {
    const out = path.join(dir, meta.hasAlpha ? 'out.png' : 'out.jpg');
    const image = sharp(file, { limitInputPixels: 150_000_000 }).rotate().resize(2160, 3840, { fit: 'inside', withoutEnlargement: true }).toColourspace('srgb');
    const info = await (meta.hasAlpha ? image.png() : image.jpeg({ quality: 93 })).toFile(out);
    return done(out, meta.hasAlpha ? '.png' : '.jpg', meta.hasAlpha ? 'image/png' : 'image/jpeg', { kind: 'image', width: info.width, height: info.height });
  }

  const probe = await probeMedia(file).catch(() => null);
  if (!probe || !(probe.durationSec > 0.02)) throw new Error('That is not a video, picture or sound ClipForge can read.');

  if (!probe.width || !probe.height || !probe.videoCodec) {
    if (!probe.hasAudio) throw new Error('That file has neither picture nor sound.');
    const out = path.join(dir, 'out.m4a');
    await runFfmpeg(['-i', file, '-map', '0:a:0', '-vn', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', out], { timeoutMs: 20 * 60 * 1000 });
    return done(out, '.m4a', 'audio/mp4', { kind: 'audio', hasAudio: true, durationSec: probe.durationSec });
  }

  if (probe.durationSec > MAX_VIDEO_SEC + 5) throw new Error('The library takes footage of up to 20 minutes. For a long video make a project.');
  const out = path.join(dir, 'out.mp4');
  const portrait = probe.height > probe.width;
  const size = portrait ? `scale='min(${SHORT_SIDE},iw)':-2` : `scale=-2:'min(${SHORT_SIDE},ih)'`;
  const run = (encoder: Awaited<ReturnType<typeof pickEncoder>>) =>
    runFfmpeg(
      [
        '-i', file, '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', `${size}:flags=lanczos,setsar=1,format=yuv420p`,
        '-fpsmax', '60',
        ...encoderArgs(encoder, { quality: 'final', crf: 19, preset: 'veryfast' }),
        // A keyframe a second: pieces start anywhere, in the preview and the render.
        '-g', '30', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', out,
      ],
      { timeoutMs: 60 * 60 * 1000, totalDurationSec: probe.durationSec },
    );
  const encoder = await pickEncoder();
  await run(encoder).catch(async (err) => {
    if (encoder === 'libx264') throw err;
    markHardwareFailed();
    await run('libx264');
  });
  const [final, shots] = await Promise.all([probeMedia(out), detectSceneCuts(out, 0, probe.durationSec, { threshold: 0.28 }).catch(() => [])]);
  return done(out, '.mp4', 'video/mp4', {
    kind: 'video', width: final.width, height: final.height, durationSec: final.durationSec, hasAudio: final.hasAudio, shots: shots.slice(0, 600),
  });
}

// --- Reading back -------------------------------------------------------------

export async function mediaDto(row: MediaAsset) {
  const url = row.storageKey ? (await getStorage().getSignedUrl(row.storageKey, 6 * 3600)).url : null;
  return {
    id: row.id,
    kind: row.kind as MediaInfo['kind'] | '',
    status: row.status,
    name: row.name,
    note: row.note,
    tags: row.tags,
    sourceUrl: row.sourceUrl,
    width: row.width,
    height: row.height,
    durationSec: row.durationSec,
    hasAudio: row.hasAudio,
    sizeBytes: Number(row.sizeBytes),
    shots: (row.shots as number[] | null) ?? [],
    error: inPortuguese(row.error),
    createdAt: row.createdAt,
    url,
  };
}
export type MediaDto = Awaited<ReturnType<typeof mediaDto>>;

export async function listMedia(userId: string, filter: { q?: string; kind?: string; ids?: string[] } = {}) {
  // A restart in the middle of an import leaves its row waiting for ever.
  const waiting = await prisma.mediaAsset.findMany({ where: { userId, status: 'processing' }, select: { id: true } });
  const lost = waiting.filter((w) => !active.has(w.id)).map((w) => w.id);
  if (lost.length) {
    // One made this very moment is about to be queued.
    await prisma.mediaAsset.updateMany({
      where: { id: { in: lost }, createdAt: { lt: new Date(Date.now() - 60_000) } },
      data: { status: 'failed', error: 'ClipForge restarted during the import. Import it again.' },
    });
  }
  const q = filter.q?.trim();
  return prisma.mediaAsset.findMany({
    where: {
      userId,
      ...(filter.ids ? { id: { in: filter.ids } } : {}),
      ...(filter.kind ? { kind: filter.kind } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { note: { contains: q, mode: 'insensitive' } },
              { tags: { hasSome: q.toLowerCase().split(/[\s,]+/) } },
            ],
          }
        : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
}

export async function requireMedia(userId: string, id: string): Promise<MediaAsset> {
  const row = await prisma.mediaAsset.findFirst({ where: { id, userId } });
  if (!row) throw errors.notFound('Media');
  return row;
}

export async function deleteMedia(userId: string, id: string): Promise<void> {
  const row = await requireMedia(userId, id);
  await prisma.mediaAsset.delete({ where: { id: row.id } });
  await getStorage().deletePrefix(storageKeys.mediaPrefix(userId, row.id)).catch(() => 0);
}

/** What a design needs to know about the items it uses. Music tracks count as sounds. */
export async function mediaInfo(userId: string, ids: string[]): Promise<Record<string, MediaInfo & { key: string }>> {
  if (!ids.length) return {};
  const [assets, tracks] = await Promise.all([
    prisma.mediaAsset.findMany({ where: { userId, id: { in: ids }, status: 'ready' } }),
    prisma.musicTrack.findMany({ where: { userId, id: { in: ids } } }),
  ]);
  return Object.fromEntries([
    ...assets.map((a) => [a.id, { key: a.storageKey, kind: a.kind as MediaInfo['kind'], width: a.width, height: a.height, durationSec: a.durationSec, hasAudio: a.hasAudio }]),
    ...tracks.filter((t) => t.storageKey).map((t) => [t.id, { key: t.storageKey, kind: 'audio' as const, width: 0, height: 0, durationSec: t.durationSec, hasAudio: true }]),
  ]);
}

/** Frames of a video (or the picture itself) for an AI to look at. */
export async function mediaFrames(row: MediaAsset, times: number[], width: number): Promise<Array<{ timeSec: number; image: Buffer }>> {
  if (row.status !== 'ready') throw errors.conflict(row.status === 'failed' ? `That import failed: ${row.error}` : 'That media is still being imported.');
  if (row.kind === 'audio') throw errors.validation('A sound has no picture.');
  const local = await getStorage().toLocalPath(row.storageKey);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-look-'));
  try {
    const sharp = await loadSharp();
    if (row.kind === 'image') return [{ timeSec: 0, image: await sharp(local.path).resize(width, width * 2, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#777777' }).jpeg().toBuffer() }];
    const out: Array<{ timeSec: number; image: Buffer }> = [];
    const one = async (t: number, i: number) => {
      const at = Math.max(0, Math.min(t, row.durationSec - 0.1));
      const file = path.join(dir, `${i}.jpg`);
      await extractFrame(local.path, file, at, { width });
      return { timeSec: round(at, 2), image: await sharp(file).toBuffer() };
    };
    for (let i = 0; i < times.length; i += 4) out.push(...(await Promise.all(times.slice(i, i + 4).map((t, j) => one(t, i + j)))));
    return out;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    await local.cleanup();
  }
}

/** YouTube videos matching a query, to find footage. */
export async function searchVideos(query: string, limit: number) {
  const n = Math.max(1, Math.min(20, limit));
  const r = await fetchRemoteMetadata(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, {
    args: ['--flat-playlist', '--playlist-end', String(n)],
  });
  const entries = (Array.isArray(r.entries) ? r.entries : []) as Array<Record<string, unknown>>;
  return entries
    .filter((e) => e.id && e.duration)
    .map((e) => ({
      title: String(e.title ?? ''),
      url: String(e.url ?? `https://www.youtube.com/watch?v=${e.id}`),
      channel: String(e.channel ?? e.uploader ?? ''),
      durationSec: Number(e.duration),
      views: Number(e.view_count ?? 0) || null,
    }));
}

// --- Upload links ---------------------------------------------------------------

export interface UploadGrant extends MediaMeta {
  userId: string;
  /** The file becomes a project's source video, not a library item. */
  project?: boolean;
  /** Epoch ms. */
  expires: number;
}

const sign = (payload: string) => createHmac('sha256', env.AUTH_SECRET).update(`media-upload:${payload}`).digest('base64url');

/** A link that takes one kind of request, an upload into this library, until it expires. */
export function uploadToken(grant: UploadGrant): string {
  const payload = Buffer.from(JSON.stringify(grant)).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function readUploadToken(token: string): UploadGrant | null {
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  const a = Buffer.from(sign(payload));
  const b = Buffer.from(signature);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const grant = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as UploadGrant;
    return grant.expires > Date.now() ? grant : null;
  } catch {
    return null;
  }
}
