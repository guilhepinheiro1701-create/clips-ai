/** Light copies of renders for watching on the phone (services/review-copy.ts). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { lightCopyArgs, lightKeyOf } from '@/services/review-copy';
import { hasFfmpeg, probeMedia, runFfmpeg } from '@/video/ffmpeg';
import { runCommand } from '@/video/process';

describe('light copy keys', () => {
  it('sits next to the render', () => {
    expect(lightKeyOf('users/u/projects/p/renders/r/clip-9x16.mp4')).toBe('users/u/projects/p/renders/r/clip-9x16.light.mp4');
  });
});

describe('making a light copy', () => {
  let dir = '';
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'light-test-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function source(name: string, size: string): Promise<string> {
    const file = path.join(dir, name);
    // Noise is the worst case for a video encoder: a heavy render.
    await runCommand('ffmpeg', [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `nullsrc=s=${size}:d=6,geq=random(1)*255:128:128`,
      '-f', 'lavfi', '-i', 'sine=d=6',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file,
    ]);
    return file;
  }

  it('shrinks a portrait render to 720 wide and a low bit rate, playable from the start', async () => {
    if (!(await hasFfmpeg())) return;
    const input = await source('portrait.mp4', '1080x1920');
    const output = path.join(dir, 'portrait.light.mp4');
    await runFfmpeg(lightCopyArgs(input, output));
    const info = await probeMedia(output);
    expect([info.width, info.height]).toEqual([720, 1280]);
    expect(info.hasAudio).toBe(true);
    // maxrate 1200k + 96k audio, with some slack for the container.
    expect(((await stat(output)).size * 8) / info.durationSec).toBeLessThan(1_600_000);
    expect((await stat(output)).size).toBeLessThan((await stat(input)).size / 4);
  }, 120_000);

  it('keeps a landscape render landscape', async () => {
    if (!(await hasFfmpeg())) return;
    const input = await source('landscape.mp4', '1920x1080');
    const output = path.join(dir, 'landscape.light.mp4');
    await runFfmpeg(lightCopyArgs(input, output));
    const info = await probeMedia(output);
    expect([info.width, info.height]).toEqual([1280, 720]);
  }, 120_000);
});
