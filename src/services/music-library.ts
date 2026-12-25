/**
 * The music that comes with ClipForge: tracks whose licence allows use in
 * posted videos, listed in `src/data/music-catalog.json` and downloaded once
 * by the owner's own server from the site that publishes them. Every track is
 * brought to the same loudness, so one volume suits them all.
 *
 * A track the owner deletes stays deleted: what was installed is remembered.
 */
import 'server-only';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import catalog from '@/data/music-catalog.json';
import { prisma } from '@/lib/db';
import type { MusicSettings } from '@/lib/music';
import { AUTO_MUSIC, moodFor, pickTrack } from '@/lib/music-moods';
import { fromJsonOr } from '@/lib/json';
import type { EditorState } from '@/lib/editor-state';
import { getStorage, storageKeys } from '@/storage';
import { probeMedia, runFfmpeg } from '@/video/ffmpeg';

export interface CatalogTrack {
  key: string;
  name: string;
  artist: string;
  url: string;
  moods: string[];
  license: string;
  /** The words the licence wants beside the video; empty when it asks for none. */
  credit: string;
  /** Second of the original where the good part starts. */
  from?: number;
}
export const CATALOG = catalog as CatalogTrack[];

const MAX_BYTES = 40 * 1024 * 1024;
/** Clips last a minute or two: more of the track is only disk. */
const KEEP_SEC = 150;
const settingKey = (userId: string) => `music-catalog:${userId}`;

async function installedKeys(userId: string): Promise<string[]> {
  const row = await prisma.appSetting.findUnique({ where: { key: settingKey(userId) } });
  try {
    const keys: unknown = JSON.parse(row?.value ?? '[]');
    return Array.isArray(keys) ? keys.map(String) : [];
  } catch {
    return [];
  }
}

async function install(userId: string, track: CatalogTrack): Promise<void> {
  const res = await fetch(track.url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ClipForge)' }, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`the site answered ${res.status}`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) throw new Error('the file is too large');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-catalog-'));
  try {
    const [raw, out] = [path.join(dir, 'raw'), path.join(dir, 'track.mp3')];
    await writeFile(raw, Buffer.from(await res.arrayBuffer()));
    await runFfmpeg(['-y', '-ss', String(track.from ?? 0), '-i', raw, '-t', String(KEEP_SEC), '-vn', '-map_metadata', '-1', '-af', 'loudnorm=I=-16:TP=-1.5:LRA=9', '-ar', '44100', '-ac', '2', '-b:a', '160k', out]);
    const probe = await probeMedia(out);
    if (!probe.hasAudio || probe.durationSec < 10) throw new Error('the file has no usable music');
    const row = await prisma.musicTrack.create({
      data: { userId, name: `${track.name} · ${track.artist}`.slice(0, 120), storageKey: '', durationSec: probe.durationSec, sizeBytes: (await stat(out)).size, moods: track.moods, credit: track.credit, license: track.license },
    });
    try {
      const key = storageKeys.music(userId, `${row.id}.mp3`);
      await getStorage().putFile(key, out, 'audio/mpeg');
      await prisma.musicTrack.update({ where: { id: row.id }, data: { storageKey: key } });
    } catch (err) {
      await prisma.musicTrack.delete({ where: { id: row.id } }).catch(() => {});
      throw err;
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

let running: Promise<number> | null = null;
/** Tries left after a run that missed something, half an hour apart: the server may have started before the network. */
let triesLeft = 6;
const RETRY_MS = 30 * 60_000;

/** Downloads what is missing, one at a time. */
export function installCatalog(): Promise<number> {
  running ??= (async () => {
    let added = 0;
    let missed = 0;
    for (const { id: userId } of await prisma.user.findMany({ select: { id: true } })) {
      const done = await installedKeys(userId);
      for (const track of CATALOG) {
        if (done.includes(track.key)) continue;
        try {
          await install(userId, track);
        } catch (err) {
          console.warn(`[music] "${track.name}" was not added:`, (err as Error).message);
          missed++;
          continue;
        }
        done.push(track.key);
        added++;
        const value = JSON.stringify(done);
        await prisma.appSetting.upsert({ where: { key: settingKey(userId) }, create: { key: settingKey(userId), value }, update: { value } });
      }
    }
    if (added) console.log(`[music] ${added} tracks added to the library.`);
    if (missed && triesLeft-- > 0) setTimeout(() => void installCatalog().catch(() => {}), RETRY_MS).unref();
    return added;
  })().finally(() => { running = null; });
  return running;
}

/** The bed for a new clip, or null when the library has nothing for it. */
export async function autoMusic(userId: string, clip: { kind?: string | null; text: string; seed: string }): Promise<MusicSettings | null> {
  const [tracks, last] = await Promise.all([
    prisma.musicTrack.findMany({ where: { userId, storageKey: { not: '' }, moods: { isEmpty: false } }, select: { id: true, moods: true } }),
    prisma.clip.findMany({ where: { project: { userId } }, orderBy: { createdAt: 'desc' }, take: 12, select: { editorState: true } }),
  ]);
  const recent = last.flatMap((c) => fromJsonOr<EditorState>(c.editorState, {}).audio?.music?.trackId ?? []);
  const track = pickTrack(tracks, moodFor(clip.kind, clip.text), clip.seed, recent);
  return track && { ...AUTO_MUSIC, trackId: track.id };
}

/** The credit the clip's music needs beside the video, if any. */
export async function musicCredit(clipId: string): Promise<string | null> {
  const clip = await prisma.clip.findUnique({ where: { id: clipId }, select: { editorState: true } });
  const trackId = fromJsonOr<EditorState>(clip?.editorState, {}).audio?.music?.trackId;
  if (!trackId) return null;
  return (await prisma.musicTrack.findUnique({ where: { id: trackId }, select: { credit: true } }))?.credit || null;
}
