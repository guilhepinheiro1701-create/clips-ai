/**
 * Light copies of rendered clips, for watching on the phone.
 *
 * A finished render is made for posting: 1080×1920 at a quality that often
 * runs at 6–10 Mbit/s. Over Tailscale (often a relay) on mobile data the phone
 * gets less than that, so the video plays, catches up with what has arrived
 * and stalls halfway. The light copy is 720 px wide at about 1.2 Mbit/s: it
 * arrives several times faster than it plays, and is plenty to judge a cut.
 *
 * It sits next to the render (`clip-9x16.mp4` → `clip-9x16.light.mp4`), so a
 * new render gets its own and deleting the render's folder deletes it too.
 * Copies are made one at a time, in the order asked, in the background; the
 * review list asks for every open item's copy, newest first.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getStorage } from '@/storage';
import { runFfmpeg } from '@/video/ffmpeg';

const LIGHT = '.light.mp4';

/** Where a render's light copy lives. */
export function lightKeyOf(outputKey: string): string {
  return outputKey.replace(/\.mp4$/i, '') + LIGHT;
}

/** The ffmpeg arguments that turn `input` into a light copy at `output`. */
export function lightCopyArgs(input: string, output: string): string[] {
  return [
    '-i', input,
    // At most 720 px on the short side, either orientation; even sizes for H.264.
    '-vf', "scale='if(gt(iw,ih),-2,min(720,iw))':'if(gt(iw,ih),min(720,ih),-2)':flags=bicubic,format=yuv420p",
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-maxrate', '1200k', '-bufsize', '2400k',
    '-profile:v', 'main', '-threads', '2',
    '-c:a', 'aac', '-b:a', '96k', '-ac', '2',
    '-movflags', '+faststart',
    output,
  ];
}

const known = new Set<string>();
const waiting: string[] = [];
const queued = new Set<string>();
/** When a copy last failed: the list asks again on every refresh, so wait before trying again. */
const failedAt = new Map<string, number>();
const RETRY_MS = 10 * 60_000;
let busy = false;

/**
 * The light copy's key when it exists; otherwise null, and it is queued. It
 * never fails: without a light copy the phone plays the render itself.
 */
export async function lightCopyOf(outputKey: string): Promise<string | null> {
  const key = lightKeyOf(outputKey);
  if (known.has(key)) return key;
  try {
    if (await getStorage().exists(key)) {
      known.add(key);
      return key;
    }
    queueLightCopy(outputKey);
  } catch {
    // Storage could not answer: the render is still there to play.
  }
  return null;
}

export function queueLightCopy(outputKey: string): void {
  if (queued.has(outputKey) || Date.now() - (failedAt.get(outputKey) ?? 0) < RETRY_MS) return;
  queued.add(outputKey);
  waiting.push(outputKey);
  void pump();
}

async function pump(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      try {
        known.add(await makeLightCopy(next));
      } catch (err) {
        failedAt.set(next, Date.now());
        console.warn('[review-copy] light copy failed for', next, (err as Error).message);
      } finally {
        queued.delete(next);
      }
    }
  } finally {
    busy = false;
  }
}

/** Make one light copy now. Returns its key. */
export async function makeLightCopy(outputKey: string): Promise<string> {
  const storage = getStorage();
  const key = lightKeyOf(outputKey);
  const source = await storage.toLocalPath(outputKey);
  const dir = await mkdtemp(path.join(tmpdir(), 'light-'));
  try {
    const out = path.join(dir, 'light.mp4');
    await runFfmpeg(lightCopyArgs(source.path, out));
    await storage.putFile(key, out, 'video/mp4');
    return key;
  } finally {
    await source.cleanup().catch(() => {});
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
