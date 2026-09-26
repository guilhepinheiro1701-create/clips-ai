/**
 * The audio chain.
 *
 * The integration half measures the rendered file with ffmpeg's ebur128 meter
 * — a different instrument from the loudnorm pass the chain uses — so a clip
 * that is "normalised" only according to its own bookkeeping would still fail.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { runCommand } from '@/video/process';
import { hasFfmpeg, probeMedia } from '@/video/ffmpeg';
import { renderClip } from '@/video/render';
import {
  buildAudioFilter,
  parseLoudnormReport,
  preLevelFilters,
  type LoudnessMeasurement,
} from '@/video/audio-chain';
import { DEFAULT_AUDIO_SETTINGS, resolveAudioSettings, type AudioSettings } from '@/lib/audio-settings';
import { getPresetConfig } from '@/lib/captions/presets';
import type { RenderSpec } from '@/types';

const MEASURED: LoudnessMeasurement = {
  inputI: -31.2, inputTp: -12.4, inputLra: 3.1, inputThresh: -41.5, targetOffset: 0.3,
};

const settings = (patch: Partial<AudioSettings>): AudioSettings => resolveAudioSettings(patch);

describe('parseLoudnormReport', () => {
  const report = (i: string) => `[Parsed_loudnorm_0 @ 0x55]
{
	"input_i" : "${i}",
	"input_tp" : "-12.40",
	"input_lra" : "3.10",
	"input_thresh" : "-41.50",
	"output_i" : "-14.02",
	"normalization_type" : "dynamic",
	"target_offset" : "0.30"
}`;

  it('reads the measured values', () => {
    expect(parseLoudnormReport(`frame=1\n${report('-31.20')}`)).toEqual(MEASURED);
  });

  it('treats a silent clip as nothing to level', () => {
    // loudnorm reports -inf for digital silence; gaining that up is meaningless.
    expect(parseLoudnormReport(report('-inf'))).toBeNull();
  });

  it('survives stderr with no report in it', () => {
    expect(parseLoudnormReport('Output file #0 does not contain any stream')).toBeNull();
    expect(parseLoudnormReport('{ not json')).toBeNull();
  });
});

describe('buildAudioFilter', () => {
  it('does nothing when nothing is switched on', () => {
    const off = settings({ normalize: false, fadeInSec: 0, fadeOutSec: 0 });
    expect(buildAudioFilter(off, 30, null)).toBeNull();
  });

  it('runs clean → shape → level → fade, in that order', () => {
    const chain = buildAudioFilter(
      settings({ normalize: true, denoise: 'light', enhanceVoice: true }),
      30,
      MEASURED,
    )!;
    const at = (needle: string) => chain.indexOf(needle);

    expect(at('highpass')).toBeGreaterThanOrEqual(0);
    expect(at('highpass')).toBeLessThan(at('afftdn'));
    expect(at('afftdn')).toBeLessThan(at('acompressor'));
    expect(at('acompressor')).toBeLessThan(at('loudnorm'));
    expect(at('loudnorm')).toBeLessThan(at('afade=t=in'));
    expect(chain.endsWith('aresample=48000')).toBe(true);
  });

  it('uses the measured, linear mode — never the pumping single pass', () => {
    const chain = buildAudioFilter(settings({ normalize: true }), 30, MEASURED)!;
    expect(chain).toContain('measured_I=-31.2');
    expect(chain).toContain('linear=true');
  });

  it('leaves loudness alone when it could not be measured', () => {
    const chain = buildAudioFilter(settings({ normalize: true }), 30, null)!;
    expect(chain).not.toContain('loudnorm');
  });

  it('limits the voice chain when nothing else polices its gain', () => {
    // alimiter's `level` defaults to on, which would re-level its own output.
    const chain = buildAudioFilter(settings({ normalize: false, enhanceVoice: true }), 30, null)!;
    expect(chain).toContain('alimiter');
    expect(chain).toContain('level=0');
  });

  it('leaves peaks to loudnorm when it is levelling', () => {
    // A limiter after a measured loudnorm cost 0.2 LU on a clip whose peaks
    // never reached it; loudnorm already holds the true-peak ceiling.
    expect(buildAudioFilter(settings({ normalize: true, enhanceVoice: true }), 30, MEASURED)).not.toContain('alimiter');
  });

  it('never lets fades eat a short clip', () => {
    const chain = buildAudioFilter(settings({ fadeInSec: 2, fadeOutSec: 2 }), 3, null)!;
    expect(chain).toContain('afade=t=in:st=0:d=1');
    expect(chain).toContain('afade=t=out:st=2:d=1');
  });

  it('only filters for voice when asked', () => {
    expect(preLevelFilters(DEFAULT_AUDIO_SETTINGS)).toEqual([]);
  });
});

describe('resolveAudioSettings', () => {
  it('fills gaps from the defaults and clamps nonsense', () => {
    const s = resolveAudioSettings({ targetLufs: 5, denoise: 'max' as never, fadeOutSec: -1 });
    expect(s.targetLufs).toBe(-8);
    expect(s.denoise).toBe('off');
    expect(s.fadeOutSec).toBe(0);
    expect(s.normalize).toBe(true);
  });

  it('gives an old spec with no audio block the defaults', () => {
    expect(resolveAudioSettings(null)).toEqual(DEFAULT_AUDIO_SETTINGS);
  });
});

// ---------------------------------------------------------------------------
// Real renders
// ---------------------------------------------------------------------------

let workDir: string;

async function integratedLufs(file: string): Promise<number> {
  const { stderr } = await runCommand('ffmpeg', [
    '-hide_banner', '-nostdin', '-i', file, '-vn', '-af', 'ebur128', '-f', 'null', '-',
  ], { timeoutMs: 60_000, stderrLimit: 1024 * 1024 });
  const summary = stderr.slice(stderr.lastIndexOf('Summary:'));
  const m = /I:\s+(-?[\d.]+) LUFS/.exec(summary);
  if (!m) throw new Error('no loudness summary');
  return Number.parseFloat(m[1]);
}

function spec(patch: Partial<RenderSpec>): RenderSpec {
  return {
    clipId: 'c', sourceKey: 'k', start: 0, end: 6, aspectRatio: '16:9',
    reframe: null, captions: [], captionStyle: getPresetConfig('minimal'),
    overlays: [], watermark: null, zoom: 1, autoZoom: null, audio: null,
    ...patch,
  };
}

beforeAll(async () => {
  if (!(await hasFfmpeg())) return;
  workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-audio-'));

  // A quiet recording: a tone around -38 LUFS, the level of a phone left on a
  // table across the room.
  await runCommand('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=black:s=320x180:d=8:r=30',
    '-f', 'lavfi', '-i', 'sine=f=330:d=8:sample_rate=48000,volume=0.02',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', path.join(workDir, 'quiet.mp4'),
  ], { timeoutMs: 60_000 });

  await runCommand('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=black:s=320x180:d=8:r=30',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    path.join(workDir, 'silent-video.mp4'),
  ], { timeoutMs: 60_000 });

  // Gameplay-shaped: a low noise bed with one loud burst. Its loudness range is
  // wider than loudnorm's default target, which is what pushed it off target.
  await runCommand('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=black:s=320x180:d=20:r=30',
    '-f', 'lavfi', '-i', 'anoisesrc=color=pink:amplitude=1:duration=20:sample_rate=48000:seed=7',
    '-filter_complex', "[1:a]volume='0.02+0.6*between(t,11,12.5)':eval=frame[a]",
    '-map', '0:v', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', path.join(workDir, 'burst.mp4'),
  ], { timeoutMs: 60_000 });
}, 120_000);

afterAll(async () => {
  if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => {});
});

describe.runIf(await hasFfmpeg())('rendering with the audio chain', () => {
  it('brings a quiet clip up to the target loudness', async () => {
    const input = path.join(workDir, 'quiet.mp4');
    const before = await integratedLufs(input);
    expect(before).toBeLessThan(-30); // the fixture really is quiet

    const out = path.join(workDir, 'normalised.mp4');
    await renderClip({
      inputPath: input, outputPath: out, preset: 'ultrafast',
      spec: spec({ audio: { normalize: true, targetLufs: -14 } }),
    });

    expect(Math.abs((await integratedLufs(out)) - -14)).toBeLessThan(1.5);
  }, 120_000);

  it('hits the target on a clip with wide dynamics too', async () => {
    const out = path.join(workDir, 'burst-out.mp4');
    await renderClip({
      inputPath: path.join(workDir, 'burst.mp4'), outputPath: out, preset: 'ultrafast',
      // Normalisation alone: the voice chain's compressor narrows the range to
      // ~4.6 LU, which fits the default and would not exercise this at all.
      // Uncompressed, this fixture measures ~27 LU.
      spec: spec({ start: 2, end: 19.5, audio: { normalize: true, targetLufs: -16 } }),
    });
    expect(Math.abs((await integratedLufs(out)) - -16)).toBeLessThan(0.5);
  }, 120_000);

  it('leaves the level alone when normalisation is off', async () => {
    const input = path.join(workDir, 'quiet.mp4');
    const out = path.join(workDir, 'untouched.mp4');
    await renderClip({
      inputPath: input, outputPath: out, preset: 'ultrafast',
      spec: spec({ audio: { normalize: false } }),
    });

    expect(Math.abs((await integratedLufs(out)) - (await integratedLufs(input)))).toBeLessThan(1.5);
  }, 120_000);

  it('still renders a source that has no audio track', async () => {
    const out = path.join(workDir, 'no-audio-out.mp4');
    await renderClip({
      inputPath: path.join(workDir, 'silent-video.mp4'), outputPath: out, preset: 'ultrafast',
      spec: spec({ audio: { normalize: true, enhanceVoice: true, denoise: 'strong' } }),
    });

    const probe = await probeMedia(out);
    expect(probe.durationSec).toBeGreaterThan(5);
    expect(probe.hasAudio).toBe(false);
  }, 120_000);

  it('runs the full voice chain without breaking the render', async () => {
    const out = path.join(workDir, 'full-chain.mp4');
    await renderClip({
      inputPath: path.join(workDir, 'quiet.mp4'), outputPath: out, preset: 'ultrafast',
      spec: spec({
        audio: { normalize: true, enhanceVoice: true, denoise: 'strong', fadeInSec: 0.5, fadeOutSec: 1 },
      }),
    });

    const probe = await probeMedia(out);
    expect(probe.hasAudio).toBe(true);
    expect(Math.abs(probe.durationSec - 6)).toBeLessThan(0.3);
  }, 120_000);
});

describe('keeping loudnorm in its precise mode', () => {
  it('widens the range target to fit a clip with wide dynamics', () => {
    // Measured LRA 12.2 against the default 11 made loudnorm fall back to its
    // dynamic mode, which landed a real render at -15.0 for a -16 target.
    const wide = { ...MEASURED, inputLra: 12.2 };
    expect(buildAudioFilter(settings({ normalize: true }), 30, wide)).toContain('LRA=13.2');
  });

  it('keeps the standard range for ordinary speech', () => {
    expect(buildAudioFilter(settings({ normalize: true }), 30, MEASURED)).toContain('LRA=11:');
  });
});
