/**
 * iPhone .MOV sources: portrait video stored as landscape frames plus a
 * rotation tag, and more than one audio track (iPhones add a spatial-audio
 * track ffmpeg cannot decode). Probing must report the upright size, and the
 * render must take only the first audio track.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { env } from '@/lib/env';
import { runCommand } from '@/video/process';
import { displaySize, hasFfmpeg, probeMedia } from '@/video/ffmpeg';
import { planReframe } from '@/video/reframe';
import { renderClip } from '@/video/render';
import { getPresetConfig } from '@/lib/captions/presets';
import type { RenderSpec } from '@/types';

describe('displaySize', () => {
  it('swaps width and height for a quarter turn in the display matrix', () => {
    const stream = { width: 3840, height: 2160, side_data_list: [{ side_data_type: 'Display Matrix', rotation: -90 }] };
    expect(displaySize(stream)).toEqual({ width: 2160, height: 3840 });
  });

  it('reads the legacy rotate tag', () => {
    expect(displaySize({ width: 1920, height: 1080, tags: { rotate: '270' } })).toEqual({ width: 1080, height: 1920 });
  });

  it('keeps the coded size for no rotation or a half turn', () => {
    expect(displaySize({ width: 1920, height: 1080 })).toEqual({ width: 1920, height: 1080 });
    expect(displaySize({ width: 1920, height: 1080, side_data_list: [{ side_data_type: 'Display Matrix', rotation: 180 }] }))
      .toEqual({ width: 1920, height: 1080 });
  });
});

const ffmpegAvailable = await hasFfmpeg();
let workDir: string;
let sourcePath: string;

beforeAll(async () => {
  if (!ffmpegAvailable) return;
  workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-iphone-'));
  const basePath = path.join(workDir, 'base.mov');
  sourcePath = path.join(workDir, 'rotated.mov');

  // Landscape-coded 640x360 frames with two audio tracks...
  await runCommand(env.FFMPEG_PATH, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=6:r=30',
    '-f', 'lavfi', '-i', 'sine=frequency=220:duration=6:sample_rate=48000',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6:sample_rate=48000',
    '-map', '0:v', '-map', '1:a', '-map', '2:a',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest',
    basePath,
  ], { timeoutMs: 120_000 });
  // ...tagged with a quarter turn, the way an iPhone records portrait video.
  await runCommand(env.FFMPEG_PATH, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-display_rotation:v:0', '90',
    '-i', basePath,
    '-map', '0', '-c', 'copy',
    sourcePath,
  ], { timeoutMs: 120_000 });
}, 180_000);

afterAll(async () => {
  if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => {});
});

describe.runIf(ffmpegAvailable)('rotated multi-track source', () => {
  it('probes the upright size', async () => {
    const probe = await probeMedia(sourcePath);
    expect(probe.width).toBe(360);
    expect(probe.height).toBe(640);
  });

  it('takes a song with cover art for a sound', async () => {
    const song = path.join(workDir, 'song.mp3');
    await runCommand(env.FFMPEG_PATH, [
      '-y', '-f', 'lavfi', '-i', 'sine=duration=1', '-f', 'lavfi', '-i', 'color=red:size=64x64:duration=1:rate=1',
      '-map', '0', '-map', '1', '-frames:v', '1', '-c:v', 'mjpeg', '-disposition:v', 'attached_pic', song,
    ], { timeoutMs: 60_000 });
    expect(await probeMedia(song)).toMatchObject({ width: 0, height: 0, videoCodec: null, hasAudio: true });
  });

  it('renders a 9:16 clip with one audio track', async () => {
    const probe = await probeMedia(sourcePath);
    const reframe = planReframe({
      aspectRatio: '9:16',
      sourceWidth: probe.width,
      sourceHeight: probe.height,
      detections: [],
      start: 1,
      end: 4,
    });
    // An upright 9:16 source fills a 9:16 frame: no sideways crop.
    expect(reframe.keyframes[0].w).toBe(probe.width);

    const spec: RenderSpec = {
      clipId: 'iphone',
      sourceKey: 'iphone',
      start: 1,
      end: 4,
      aspectRatio: '9:16',
      reframe,
      captions: [],
      captionStyle: getPresetConfig('viral'),
      overlays: [],
      watermark: null,
      zoom: 1,
    };
    const outputPath = path.join(workDir, 'clip.mp4');
    await renderClip({ inputPath: sourcePath, outputPath, spec, preset: 'ultrafast' });

    const out = await probeMedia(outputPath);
    expect(out.width).toBe(1080);
    expect(out.height).toBe(1920);
    const { stdout } = await runCommand(env.FFPROBE_PATH, [
      '-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', outputPath,
    ]);
    expect(stdout.trim().split('\n')).toHaveLength(1);
  }, 300_000);
});
