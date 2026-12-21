/**
 * Sound effects: which sounds a clip gets, and that the render really mixes
 * them in where the editor plays them.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { planSfx, sfxInOutput, SFX_PEAK, POP_MIN_GAP_SEC } from '@/lib/sfx';
import { renderClip } from '@/video/render';
import { hasFfmpeg, probeMedia } from '@/video/ffmpeg';
import { runCommand } from '@/video/process';
import { getPresetConfig } from '@/lib/captions/presets';
import type { RenderSpec } from '@/types';

const punch = (at: number) => [
  { t: at, z: 1 },
  { t: at + 0.4, z: 1.2 },
  { t: at + 1, z: 1.2 },
  { t: at + 1.4, z: 1 },
];

describe('planning the sounds', () => {
  it('puts a whoosh on every punch in, its peak on the middle of the ramp', () => {
    const events = planSfx({ zoomKeyframes: [{ t: 0, z: 1 }, ...punch(3), ...punch(9), { t: 20, z: 1 }], duration: 20 });
    const whooshes = events.filter((e) => e.sound === 'whoosh');
    expect(whooshes.map((e) => e.t)).toEqual([3.2 - SFX_PEAK.whoosh, 9.2 - SFX_PEAK.whoosh].map((t) => Number(t.toFixed(3))));
  });

  it('pops on highlighted words, sparingly and clear of a whoosh', () => {
    const cues = [
      { start: 1, end: 2, emphasis: [0] },
      { start: 2.5, end: 3, emphasis: [0] }, // too soon after the last pop
      { start: 8, end: 9, emphasis: [1] }, // next to the punch at 7.8 → 8.2
      { start: 10, end: 11, emphasis: [0] },
      { start: 12, end: 13 }, // nothing highlighted
    ];
    const events = planSfx({ zoomKeyframes: [{ t: 0, z: 1 }, ...punch(8), { t: 20, z: 1 }], cues, duration: 20 });
    const pops = events.filter((e) => e.sound === 'pop').map((e) => e.t + SFX_PEAK.pop);
    expect(pops.map((t) => Number(t.toFixed(2)))).toEqual([1, 10]);
    expect(pops[1] - pops[0]).toBeGreaterThanOrEqual(POP_MIN_GAP_SEC);
  });

  it('has nothing to play for a clip with no zoom and no highlights', () => {
    expect(planSfx({ zoomKeyframes: null, cues: [{ start: 1, end: 2 }], duration: 10 })).toEqual([]);
  });

  it('follows cut pauses: later sounds move up, one inside a cut is dropped', () => {
    const events = [
      { t: 1, sound: 'pop' as const, gainDb: -15 },
      { t: 4, sound: 'whoosh' as const, gainDb: -9 },
      { t: 8, sound: 'whoosh' as const, gainDb: -9 },
    ];
    expect(sfxInOutput(events, [{ start: 3, end: 5 }]).map((e) => e.t)).toEqual([1, 6]);
  });
});

// ---------------------------------------------------------------------------

let workDir: string;

function spec(patch: Partial<RenderSpec>): RenderSpec {
  return {
    clipId: 'c', sourceKey: 'k', start: 0, end: 6, aspectRatio: '16:9',
    reframe: null, captions: [], captionStyle: getPresetConfig('minimal'),
    overlays: [], watermark: null, zoom: 1, autoZoom: null, audio: { normalize: false },
    ...patch,
  };
}

/** Peak level, dBFS, of an output's audio between two times. */
async function peakDb(file: string, from: number, to: number): Promise<number> {
  const { stderr } = await runCommand('ffmpeg', [
    '-hide_banner', '-nostdin', '-ss', String(from), '-t', String(to - from), '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-',
  ], { timeoutMs: 60_000, stderrLimit: 1024 * 1024 });
  const m = /max_volume:\s+(-?[\d.]+|-inf) dB/.exec(stderr);
  return m && m[1] !== '-inf' ? Number.parseFloat(m[1]) : -120;
}

beforeAll(async () => {
  if (!(await hasFfmpeg())) return;
  workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-sfx-'));
  await runCommand('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=black:s=320x180:d=6:r=30',
    '-f', 'lavfi', '-i', 'sine=f=220:d=6:sample_rate=48000,volume=0.01',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', path.join(workDir, 'voice.mp4'),
  ], { timeoutMs: 60_000 });
  await runCommand('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=black:s=320x180:d=6:r=30',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    path.join(workDir, 'mute.mp4'),
  ], { timeoutMs: 60_000 });
}, 120_000);

afterAll(async () => {
  if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => {});
});

describe.runIf(await hasFfmpeg())('rendering with sound effects', () => {
  const whooshAt2 = [{ t: 2 - SFX_PEAK.whoosh, sound: 'whoosh' as const, gainDb: -9 }];

  it('mixes the whoosh under the voice, where the plan puts it', async () => {
    const plain = path.join(workDir, 'plain.mp4');
    const mixed = path.join(workDir, 'mixed.mp4');
    await renderClip({ inputPath: path.join(workDir, 'voice.mp4'), outputPath: plain, preset: 'ultrafast', spec: spec({}) });
    await renderClip({ inputPath: path.join(workDir, 'voice.mp4'), outputPath: mixed, preset: 'ultrafast', spec: spec({ sfx: whooshAt2 }) });

    // Louder around the peak, unchanged away from it, and the same length.
    expect((await peakDb(mixed, 1.8, 2.2)) - (await peakDb(plain, 1.8, 2.2))).toBeGreaterThan(6);
    expect(Math.abs((await peakDb(mixed, 4, 5.5)) - (await peakDb(plain, 4, 5.5)))).toBeLessThan(1);
    expect(Math.abs((await probeMedia(mixed)).durationSec - 6)).toBeLessThan(0.3);
  }, 120_000);

  it('still renders when the sound files are missing', async () => {
    const out = path.join(workDir, 'no-files.mp4');
    await renderClip({
      inputPath: path.join(workDir, 'voice.mp4'), outputPath: out, preset: 'ultrafast',
      spec: spec({ sfx: whooshAt2 }), sfxDir: path.join(workDir, 'nowhere'),
    });
    expect((await probeMedia(out)).hasAudio).toBe(true);
  }, 120_000);

  it('gives a source with no audio track the effects alone', async () => {
    const out = path.join(workDir, 'mute-out.mp4');
    await renderClip({ inputPath: path.join(workDir, 'mute.mp4'), outputPath: out, preset: 'ultrafast', spec: spec({ sfx: whooshAt2 }) });
    expect((await probeMedia(out)).hasAudio).toBe(true);
    expect(await peakDb(out, 1.8, 2.2)).toBeGreaterThan(-30);
  }, 120_000);
});
