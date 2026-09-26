import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  KEEP_AROUND_WORDS_SEC,
  clipRemovals,
  findPauses,
  joinTimes,
  keptSegments,
  outputDuration,
  remapCues,
  remapZoomKeyframes,
  toOutputTime,
  toSourceTime,
} from '@/lib/pauses';
import type { TranscriptWord } from '@/types';
import { mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { renderClip } from '@/video/render';
import { probeMedia } from '@/video/ffmpeg';
import { getPresetConfig } from '@/lib/captions/presets';
import type { RenderSpec } from '@/types';

const w = (word: string, s: number, e: number): TranscriptWord => ({ w: word, s, e });

// Source seconds. A 1.5s pause after "tudo", a 0.3s one after "isso".
const WORDS = [w('olha', 100, 100.4), w('só', 100.45, 100.7), w('tudo', 100.75, 101.1),
  w('isso', 102.6, 103), w('aqui', 103.3, 103.7)];

describe('findPauses', () => {
  it('removes a long gap between words, keeping a margin around them', () => {
    const cuts = findPauses({ words: WORDS, clipStart: 99, clipEnd: 105, minPauseSec: 0.6 });
    expect(cuts).toHaveLength(1);
    expect(cuts[0].start).toBeCloseTo(101.1 + KEEP_AROUND_WORDS_SEC, 3);
    expect(cuts[0].end).toBeCloseTo(102.6 - KEEP_AROUND_WORDS_SEC, 3);
  });

  it('leaves short gaps alone', () => {
    expect(findPauses({ words: WORDS, clipStart: 99, clipEnd: 105, minPauseSec: 2 })).toEqual([]);
  });

  it('keeps a gap that is not quiet', () => {
    // No words, but loud: a laugh, a gunshot. Not dead air.
    const cuts = findPauses({
      words: WORDS, clipStart: 99, clipEnd: 105, minPauseSec: 0.6,
      loudness: () => 0.8,
    });
    expect(cuts).toEqual([]);
  });

  it('never cuts before the first word or after the last', () => {
    // 1s of silence at each end of the clip: that is the trim's job.
    const cuts = findPauses({ words: WORDS, clipStart: 99, clipEnd: 104.7, minPauseSec: 0.6 });
    for (const c of cuts) {
      expect(c.start).toBeGreaterThan(100.4);
      expect(c.end).toBeLessThan(103.3);
    }
  });
});

describe('timeline mapping', () => {
  // Clip seconds: cuts at 2-3 and 5-7 in a 10s clip.
  const removed = [{ start: 2, end: 3 }, { start: 5, end: 7 }];

  it('round-trips between clip and output time', () => {
    for (const t of [0, 1.5, 3, 4.9, 7, 9.99]) {
      expect(toSourceTime(toOutputTime(t, removed), removed)).toBeCloseTo(t, 3);
    }
  });

  it('shortens the clip by what was removed', () => {
    expect(outputDuration(10, removed)).toBe(7);
    expect(keptSegments(10, removed)).toEqual([{ start: 0, end: 2 }, { start: 3, end: 5 }, { start: 7, end: 10 }]);
    expect(joinTimes(removed)).toEqual([2, 4]);
  });

  it('lands a time inside a cut on the cut', () => {
    expect(toOutputTime(6, removed)).toBe(4);
  });

  it('turns source ranges into merged clip ranges and never removes everything', () => {
    expect(clipRemovals([{ start: 104, end: 105 }, { start: 102, end: 103 }, { start: 102.5, end: 103.5 }], 100, 110))
      .toEqual([{ start: 2, end: 3.5 }, { start: 4, end: 5 }]);
    expect(clipRemovals([{ start: 100, end: 110 }], 100, 110)).toEqual([]);
  });
});

describe('remapping what sits on the timeline', () => {
  const removed = [{ start: 2, end: 3 }];

  it('shifts captions after a cut and drops words inside it', () => {
    const cues = remapCues(
      [
        { start: 0, end: 1.5, text: 'antes', words: [w('antes', 0, 1.5)] },
        { start: 1.8, end: 4, text: 'dentro depois', words: [w('dentro', 2.1, 2.9), w('depois', 3.2, 4)] },
      ],
      removed,
    );
    expect(cues[0]).toMatchObject({ start: 0, end: 1.5 });
    expect(cues[1].text).toBe('depois');
    expect(cues[1].words![0]).toMatchObject({ s: 2.2, e: 3 });
  });

  it('pins the zoom either side of a join', () => {
    const keys = remapZoomKeyframes(
      [{ t: 0, z: 1 }, { t: 1.8, z: 1 }, { t: 2.4, z: 1.3 }, { t: 3.5, z: 1.3 }, { t: 4, z: 1 }],
      removed,
      (t) => (t >= 2.4 && t <= 3.5 ? 1.3 : 1),
    );
    expect(keys.some((k) => k.t > 1.9 && k.t < 2.1 && k.z === 1.3)).toBe(true); // after the join: mid-punch
    expect(keys.every((k) => k.t <= 3)).toBe(true); // 4s of clip → 3s of output
  });
});

// ---------------------------------------------------------------------------
// A real render
// ---------------------------------------------------------------------------
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const hasFfmpeg = spawnSync(FFMPEG, ['-version']).status === 0;
let dir = '';

beforeAll(() => {
  if (!hasFfmpeg) return;
  dir = mkdtempSync(path.join(os.tmpdir(), 'clipforge-pauses-'));
  // Brightness encodes source time: luma = 20 + 20·t, so a frame says where
  // in the source it came from. Audio: tone, 3s of silence, tone.
  const r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=30:d=8',
    '-f', 'lavfi', '-i', 'sine=f=440:d=8:sample_rate=48000',
    '-filter_complex', "[0:v]format=gray,geq=lum='20+20*T'[v];[1:a]volume='if(between(t,2,5),0,0.5)':eval=frame[a]",
    '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', path.join(dir, 'src.mp4')]);
  if (r.status !== 0) throw new Error(r.stderr.toString());
}, 60_000);

afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function lumaAt(file: string, t: number): number {
  const r = spawnSync(FFMPEG, ['-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1',
    '-vf', 'scale=32:18', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 20 });
  const px = new Uint8Array(r.stdout);
  return px.reduce((a, b) => a + b, 0) / px.length;
}

describe.runIf(hasFfmpeg)('rendering with pauses removed', () => {
  const spec = (pauses: RenderSpec['pauses']): RenderSpec => ({
    clipId: 'c', sourceKey: 'k', start: 0, end: 8, aspectRatio: '16:9', reframe: null,
    captions: [{ start: 6, end: 7.5, text: 'depois' }], captionStyle: getPresetConfig('minimal'),
    overlays: [], watermark: null, zoom: 1, autoZoom: null,
    audio: { normalize: false, fadeInSec: 0, fadeOutSec: 0 }, sourceWidth: 320, sourceHeight: 180,
    pauses,
  });

  it('cuts the pause out of picture and sound, and joins the right frames', async () => {
    const out = path.join(dir, 'cut.mp4');
    const result = await renderClip({
      inputPath: path.join(dir, 'src.mp4'), outputPath: out, preset: 'ultrafast',
      spec: spec({ enabled: true, minPauseSec: 0.6, ranges: [{ start: 2.2, end: 4.8 }] }),
    });

    expect(result.durationSec).toBeCloseTo(5.4, 2);
    expect(Math.abs((await probeMedia(out)).durationSec - 5.4)).toBeLessThan(0.15);

    // Output 1.0s is source 1.0s; output 3.0s is source 5.6s (2.6s were cut).
    const sourceTime = (luma: number) => (luma - 20) / 20;
    expect(sourceTime(lumaAt(out, 1))).toBeCloseTo(1, 0);
    expect(Math.abs(sourceTime(lumaAt(out, 3)) - 5.6)).toBeLessThan(0.25);

    // What silence is left is under half a second: the 3s gap is gone.
    const sd = spawnSync(FFMPEG, ['-hide_banner', '-nostdin', '-i', out, '-af', 'silencedetect=noise=-40dB:d=0.5', '-f', 'null', '-'],
      { encoding: 'utf8', maxBuffer: 1 << 22 });
    expect(sd.stderr).not.toMatch(/silence_start/);
  }, 120_000);

  it('does nothing when pause removal is switched off', async () => {
    const out = path.join(dir, 'uncut.mp4');
    const result = await renderClip({
      inputPath: path.join(dir, 'src.mp4'), outputPath: out, preset: 'ultrafast',
      spec: spec({ enabled: false, minPauseSec: 0.6, ranges: [{ start: 2.2, end: 4.8 }] }),
    });
    expect(result.durationSec).toBe(8);
  }, 120_000);
});
