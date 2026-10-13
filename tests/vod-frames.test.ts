/**
 * Frames the stream judge shows a model that can see, from a real file.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { frameGrabber } from '@/vod/frames';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const hasFfmpeg = spawnSync(FFMPEG, ['-version']).status === 0;

describe.skipIf(!hasFfmpeg)('frameGrabber', () => {
  let dir: string;
  let file: string;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-frames-test-'));
    file = path.join(dir, 'in.mp4');
    const res = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=10:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
    expect(res.status).toBe(0);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('returns small JPEGs for the times asked, skipping ones past the end', async () => {
    const g = await frameGrabber(file);
    try {
      const frames = await g.grab([0.5, 2, 30]);
      expect(frames).toHaveLength(2);
      for (const f of frames) {
        expect(f.mediaType).toBe('image/jpeg');
        // JPEG magic number.
        expect(f.data.subarray(0, 2).toString('hex')).toBe('ffd8');
        expect(f.data.length).toBeLessThan(200_000);
      }
      // The same instant again comes from the cache.
      const again = await g.grab([2]);
      expect(again[0].data.equals(frames[1].data)).toBe(true);
    } finally {
      await g.dispose();
    }
  });
});
