/**
 * Still frames of the joined stream file, for an AI that can see.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { extractFrame } from '@/video/ffmpeg';
import type { RequestImage } from '@/ai/providers/types';

/**
 * A grabber over one local file. Frames are small (512 px wide) — enough to
 * read a scoreboard or a face, at a few hundred tokens each — and are cached
 * by time, since neighbouring moments can ask for the same instant.
 */
export async function frameGrabber(filePath: string, opts: { width?: number; signal?: AbortSignal } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-judge-'));
  const cache = new Map<number, Promise<RequestImage | null>>();
  let n = 0;

  const one = (t: number): Promise<RequestImage | null> => {
    const key = Math.round(t * 10) / 10;
    let hit = cache.get(key);
    if (!hit) {
      const out = path.join(dir, `f${n++}.jpg`);
      hit = extractFrame(filePath, out, key, { width: opts.width ?? 512, signal: opts.signal })
        .then(() => readFile(out))
        .then((data) => (data.length > 0 ? { data, mediaType: 'image/jpeg' as const } : null))
        .catch(() => null)
        .finally(() => rm(out, { force: true }).catch(() => undefined));
      cache.set(key, hit);
    }
    return hit;
  };

  return {
    grab: async (times: number[]): Promise<RequestImage[]> => {
      const frames: RequestImage[] = [];
      // One at a time: each is an ffmpeg process, and the judge already runs
      // a few moments in parallel.
      for (const t of times) {
        const frame = await one(t);
        if (frame) frames.push(frame);
      }
      return frames;
    },
    dispose: () => rm(dir, { recursive: true, force: true }).catch(() => undefined),
  };
}
