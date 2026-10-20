/**
 * The user's music library: tracks to put under clips.
 *
 * Music files are small next to videos, so the upload is read whole (capped),
 * written to a temp file and checked by ffprobe — an audio stream and a real
 * duration — before it is stored. The extension decides nothing on its own.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { prisma } from '@/lib/db';
import { json, route } from '@/lib/api';
import { AppError, errors } from '@/lib/errors';
import { getStorage, storageKeys } from '@/storage';
import { guessContentType } from '@/storage/local';
import { probeMedia } from '@/video/ffmpeg';

export const runtime = 'nodejs';
export const maxDuration = 120;

const MAX_MUSIC_BYTES = 60 * 1024 * 1024;
const EXTENSIONS = new Set(['.mp3', '.m4a', '.aac', '.wav', '.ogg', '.opus', '.flac']);

async function withUrl<T extends { storageKey: string }>(track: T) {
  const { url } = await getStorage().getSignedUrl(track.storageKey, 6 * 3600);
  return { ...track, url };
}

export const GET = route(async ({ user }) => {
  const tracks = await prisma.musicTrack.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } });
  return json({ tracks: await Promise.all(tracks.map(withUrl)) });
});

export const POST = route(async ({ req, user }) => {
  const filename = decodeURIComponent(req.headers.get('x-file-name') ?? '').trim();
  const ext = path.extname(filename).toLowerCase();
  if (!filename || !EXTENSIONS.has(ext)) {
    throw new AppError('invalid_format', 'Upload an MP3, M4A, AAC, WAV, OGG, Opus or FLAC file.');
  }
  const declared = Number(req.headers.get('content-length') ?? 0);
  if (declared > MAX_MUSIC_BYTES) throw new AppError('file_too_large', 'Music files must be 60 MB or smaller.');

  const buffer = Buffer.from(await req.arrayBuffer());
  if (!buffer.length) throw errors.validation('The upload was empty.');
  if (buffer.length > MAX_MUSIC_BYTES) throw new AppError('file_too_large', 'Music files must be 60 MB or smaller.');

  const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-music-'));
  try {
    const local = path.join(dir, `track${ext}`);
    await writeFile(local, buffer);
    const probe = await probeMedia(local).catch(() => null);
    if (!probe?.hasAudio || !(probe.durationSec > 1)) {
      throw new AppError('invalid_format', 'That file has no playable audio.');
    }
    const track = await prisma.musicTrack.create({
      data: {
        userId: user.id,
        name: path.basename(filename, ext).slice(0, 120) || 'Track',
        storageKey: '',
        durationSec: probe.durationSec,
        sizeBytes: buffer.length,
      },
    });
    const key = storageKeys.music(user.id, `${track.id}${ext}`);
    await getStorage().putFile(key, local, guessContentType(key));
    const saved = await prisma.musicTrack.update({ where: { id: track.id }, data: { storageKey: key } });
    return json({ track: await withUrl(saved) }, { status: 201 });
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}, { rateLimit: 'upload' });
