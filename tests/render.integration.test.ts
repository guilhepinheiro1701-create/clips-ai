/**
 * Integration tests that exercise the real ffmpeg pipeline.
 *
 * They build a synthetic source video with a subject that moves left to right,
 * then assert that detection, reframing and rendering actually produce a
 * correctly-sized vertical video with burned-in captions. If ffmpeg is not
 * installed the suite skips rather than failing — the app supports that case.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm, stat, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { runCommand } from '@/video/process';
import { detectScenes, detectSilences, extractAudio, extractFrame, hasFfmpeg, pictureJumps, probeMedia } from '@/video/ffmpeg';
import { SaliencySubjectDetector } from '@/video/saliency';
import { applyShots, manualPlan, planReframe } from '@/video/reframe';
import { renderClip, renderPoster } from '@/video/render';
import { getPresetConfig } from '@/lib/captions/presets';
import type { CaptionCue, RenderSpec } from '@/types';

let workDir: string;
let sourcePath: string;
let ffmpegAvailable = false;

beforeAll(async () => {
  ffmpegAvailable = await hasFfmpeg();
  if (!ffmpegAvailable) return;

  workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-test-'));
  sourcePath = path.join(workDir, 'source.mp4');

  // A 1280x720 source with a bright subject that travels left→right, plus an
  // audio track alternating tone and silence so silence detection has real
  // boundaries to find.
  //
  // The subject is composited with `overlay`, not `drawbox`: in drawbox the
  // `t` variable is box *thickness*, not time, so an `x='...t...'` expression
  // there silently produces garbage rather than motion.
  await runCommand('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=0x101018:s=1280x720:d=12:r=30',
    '-f', 'lavfi', '-i', 'color=c=0xffcc88:s=220x280:d=12:r=30',
    '-f', 'lavfi', '-i', 'sine=frequency=220:duration=12:sample_rate=44100',
    '-filter_complex',
    "[0:v][1:v]overlay=x='120+t*70':y=180[v];" +
      "[2:a]volume='if(lt(mod(t,4),2),1,0)':eval=frame[a]",
    '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest',
    sourcePath,
  ], { timeoutMs: 120_000 });
}, 180_000);

afterAll(async () => {
  if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => {});
});

describe.runIf(await hasFfmpeg())('ffmpeg pipeline', () => {
  it('probes real media metadata', async () => {
    const probe = await probeMedia(sourcePath);
    expect(probe.width).toBe(1280);
    expect(probe.height).toBe(720);
    expect(probe.durationSec).toBeGreaterThan(11);
    expect(probe.hasAudio).toBe(true);
    expect(probe.videoCodec).toBe('h264');
  }, 60_000);

  it('extracts 16 kHz mono audio', async () => {
    const audioPath = path.join(workDir, 'audio.wav');
    const seen: number[] = [];
    await extractAudio(sourcePath, audioPath, { durationSec: 12, onProgress: (f) => seen.push(f) });

    const probe = await probeMedia(audioPath);
    expect(probe.hasAudio).toBe(true);
    expect((await stat(audioPath)).size).toBeGreaterThan(1000);
    // Progress must be reported, and must be monotonic.
    expect(seen.length).toBeGreaterThan(0);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  }, 60_000);

  it('finds real speech ranges from the silence map', async () => {
    const audioPath = path.join(workDir, 'audio.wav');
    const speech = await detectSilences(audioPath, 12, { noiseDb: -30, minSilenceSec: 0.4 });
    expect(speech.length).toBeGreaterThan(1);
    for (const range of speech) {
      expect(range.end).toBeGreaterThan(range.start);
      expect(range.end).toBeLessThanOrEqual(12.5);
    }
  }, 60_000);

  it('detects scenes without crashing on a source that has none', async () => {
    const scenes = await detectScenes(sourcePath, 12);
    expect(Array.isArray(scenes)).toBe(true);
  }, 120_000);

  it('extracts a frame', async () => {
    const framePath = path.join(workDir, 'frame.jpg');
    await extractFrame(sourcePath, framePath, 5, { width: 320 });
    const header = (await readFile(framePath)).subarray(0, 2);
    expect(header[0]).toBe(0xff); // JPEG SOI marker
    expect(header[1]).toBe(0xd8);
  }, 60_000);

  it('tracks the moving subject left to right', async () => {
    const detector = new SaliencySubjectDetector();
    const detections = await detector.detect({ filePath: sourcePath, start: 0, duration: 12, fps: 2 });

    expect(detections.length).toBeGreaterThan(4);

    const early = detections.filter((d) => d.t < 3);
    const late = detections.filter((d) => d.t > 8);
    const earlyX = early.reduce((s, d) => s + d.x + d.w / 2, 0) / Math.max(1, early.length);
    const lateX = late.reduce((s, d) => s + d.x + d.w / 2, 0) / Math.max(1, late.length);

    // The box genuinely moves right, so the detector's centre must follow it.
    expect(lateX).toBeGreaterThan(earlyX);
  }, 120_000);

  it('renders a 9:16 clip with burned-in captions', async () => {
    const detector = new SaliencySubjectDetector();
    const detections = await detector.detect({ filePath: sourcePath, start: 2, duration: 6, fps: 2 });

    const reframe = planReframe({
      aspectRatio: '9:16',
      sourceWidth: 1280,
      sourceHeight: 720,
      detections,
      start: 2,
      end: 8,
    });

    const captions: CaptionCue[] = [
      { start: 0, end: 2, text: 'first caption line', emphasis: [1] },
      { start: 2, end: 4, text: 'second caption line' },
      { start: 4, end: 6, text: 'third caption line' },
    ];

    const spec: RenderSpec = {
      clipId: 'test',
      sourceKey: 'test',
      start: 2,
      end: 8,
      aspectRatio: '9:16',
      reframe,
      captions,
      captionStyle: getPresetConfig('viral'),
      overlays: [
        {
          id: 'o1', text: 'OVERLAY', start: 0, end: 3,
          x: 0.5, y: 0.15, fontSize: 48, color: '#ffffff',
          backgroundColor: 'transparent', fontWeight: 700,
        },
      ],
      watermark: null,
      zoom: 1,
    };

    const outputPath = path.join(workDir, 'clip.mp4');
    const progress: number[] = [];

    const result = await renderClip({
      inputPath: sourcePath,
      outputPath,
      spec,
      preset: 'ultrafast',
      onProgress: (p) => progress.push(p.fraction),
    });

    expect(result.width).toBe(1080);
    expect(result.height).toBe(1920);

    const probe = await probeMedia(outputPath);
    expect(probe.width).toBe(1080);
    expect(probe.height).toBe(1920);
    expect(probe.durationSec).toBeGreaterThan(5);
    expect(probe.durationSec).toBeLessThan(7);
    expect(probe.hasAudio).toBe(true);
    expect(progress.length).toBeGreaterThan(0);
  }, 300_000);

  it('renders each aspect ratio at the right dimensions', async () => {
    const cases = [
      ['1:1', 1080, 1080],
      ['16:9', 1920, 1080],
    ] as const;

    for (const [aspect, width, height] of cases) {
      const outputPath = path.join(workDir, `clip-${aspect.replace(':', 'x')}.mp4`);
      await renderClip({
        inputPath: sourcePath,
        outputPath,
        preset: 'ultrafast',
        spec: {
          clipId: 't', sourceKey: 't', start: 1, end: 4,
          aspectRatio: aspect,
          reframe: null,
          captions: [{ start: 0, end: 3, text: 'hello' }],
          captionStyle: getPresetConfig('classic'),
          overlays: [], watermark: null, zoom: 1,
        },
      });
      const probe = await probeMedia(outputPath);
      expect(probe.width, aspect).toBe(width);
      expect(probe.height, aspect).toBe(height);
    }
  }, 300_000);

  it('applies zoom without changing the output canvas', async () => {
    const outputPath = path.join(workDir, 'clip-zoom.mp4');
    await renderClip({
      inputPath: sourcePath,
      outputPath,
      preset: 'ultrafast',
      spec: {
        clipId: 't', sourceKey: 't', start: 1, end: 3,
        aspectRatio: '9:16', reframe: null, captions: [],
        captionStyle: getPresetConfig('minimal'),
        overlays: [], watermark: null, zoom: 1.5,
      },
    });
    const probe = await probeMedia(outputPath);
    expect(probe.width).toBe(1080);
    expect(probe.height).toBe(1920);
  }, 200_000);

  it('cancels a render when the signal aborts', async () => {
    const controller = new AbortController();
    const outputPath = path.join(workDir, 'clip-cancelled.mp4');

    const promise = renderClip({
      inputPath: sourcePath,
      outputPath,
      preset: 'medium',
      signal: controller.signal,
      spec: {
        clipId: 't', sourceKey: 't', start: 0, end: 12,
        aspectRatio: '9:16', reframe: null, captions: [],
        captionStyle: getPresetConfig('viral'),
        overlays: [], watermark: null, zoom: 1,
      },
    });

    setTimeout(() => controller.abort(), 250);
    await expect(promise).rejects.toThrow(/cancelled/i);
  }, 120_000);

  it('renders a poster frame', async () => {
    const posterPath = path.join(workDir, 'poster.jpg');
    await renderPoster({
      inputPath: sourcePath,
      outputPath: posterPath,
      timeSec: 1,
      spec: {
        clipId: 't', sourceKey: 't', start: 2, end: 8,
        aspectRatio: '9:16', reframe: null, captions: [],
        captionStyle: getPresetConfig('viral'),
        overlays: [], watermark: null, zoom: 1,
      },
    });
    expect((await stat(posterPath)).size).toBeGreaterThan(500);
  }, 120_000);
});

/**
 * Read a frame as a tiny grayscale bitmap and report which columns contain the
 * bright subject. This is how we assert on rendered *content* rather than just
 * on output dimensions — a crop bug that leaves the subject out of frame is
 * invisible to a dimension check.
 */
async function brightColumns(
  file: string,
  timeSec: number,
): Promise<{ min: number; max: number } | null> {
  const { runCommandBinary } = await import('@/video/process');
  const { stdout } = await runCommandBinary('ffmpeg', [
    '-hide_banner', '-loglevel', 'error',
    '-ss', String(timeSec), '-i', file,
    '-frames:v', '1', '-vf', 'scale=64:36', '-pix_fmt', 'gray', '-f', 'rawvideo', '-',
  ], { timeoutMs: 60_000 });

  const cols: number[] = [];
  for (let x = 0; x < 64; x++) {
    let peak = 0;
    for (let y = 0; y < 36; y++) peak = Math.max(peak, stdout[y * 64 + x] ?? 0);
    if (peak > 100) cols.push(x);
  }
  return cols.length ? { min: cols[0], max: cols[cols.length - 1] } : null;
}

describe.runIf(await hasFfmpeg())('auto-reframe tracking', () => {
  it('keeps a moving subject in frame, where a static crop would lose it', async () => {
    // Sanity: the subject really does move in the source.
    const sourceEarly = await brightColumns(sourcePath, 1);
    const sourceLate = await brightColumns(sourcePath, 9);
    expect(sourceEarly).not.toBeNull();
    expect(sourceLate).not.toBeNull();
    expect(sourceLate!.min).toBeGreaterThan(sourceEarly!.min + 10);

    const detections = await new SaliencySubjectDetector().detect({
      filePath: sourcePath, start: 0, duration: 12, fps: 2,
    });
    const plan = planReframe({
      aspectRatio: '9:16',
      sourceWidth: 1280,
      sourceHeight: 720,
      detections,
      start: 0,
      end: 12,
    });

    expect(plan.keyframes.length).toBeGreaterThan(1);

    const trackedPath = path.join(workDir, 'tracked.mp4');
    await renderClip({
      inputPath: sourcePath,
      outputPath: trackedPath,
      preset: 'ultrafast',
      spec: {
        clipId: 't', sourceKey: 't', start: 0, end: 12,
        aspectRatio: '9:16', reframe: plan, captions: [],
        captionStyle: getPresetConfig('minimal'),
        overlays: [], watermark: null, zoom: 1,
      },
    });

    // The subject must be visible at both ends of the tracked render.
    const trackedEarly = await brightColumns(trackedPath, 1);
    const trackedLate = await brightColumns(trackedPath, 9);
    expect(trackedEarly, 'subject missing early in the tracked render').not.toBeNull();
    expect(trackedLate, 'subject missing late in the tracked render').not.toBeNull();

    // And it must stay roughly put, rather than sliding across the frame the
    // way it does in the source.
    const earlyCentre = (trackedEarly!.min + trackedEarly!.max) / 2;
    const lateCentre = (trackedLate!.min + trackedLate!.max) / 2;
    expect(Math.abs(lateCentre - earlyCentre)).toBeLessThan(20);
  }, 300_000);
});

describe.runIf(await hasFfmpeg())('stretches framed by hand', () => {
  it('opens for the stretch and closes again after it', async () => {
    // The subject starts on the left; a crop held on the far right misses it.
    const plan = applyShots(manualPlan(1280, 720, '9:16', 0.95, 0.5, 0), [{ start: 0.5, end: 2, view: 'wide' }]);
    const outputPath = path.join(workDir, 'shots.mp4');
    await renderClip({
      inputPath: sourcePath,
      outputPath,
      preset: 'ultrafast',
      spec: {
        clipId: 't', sourceKey: 't', start: 0, end: 4,
        aspectRatio: '9:16', reframe: plan, captions: [],
        captionStyle: getPresetConfig('minimal'),
        overlays: [], watermark: null, zoom: 1,
      },
    });
    expect(await brightColumns(outputPath, 1), 'the wide stretch shows the subject').not.toBeNull();
    expect(await brightColumns(outputPath, 3), 'the crop is back after it').toBeNull();
  }, 300_000);
});

describe.runIf(await hasFfmpeg())('camera cuts', () => {
  it('moves the crop on the frame of the cut, never before or after it', async () => {
    // The subject sits left until 2.6 s, then right. The clip starts between two frames.
    const cutSource = path.join(workDir, 'cut.mp4');
    const side = (x: number, d: number) => `color=c=0x101018:s=1280x720:d=${d}:r=30,drawbox=x=${x}:y=100:w=200:h=500:c=0xffcc88:t=fill`;
    await runCommand('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', side(160, 2.6), '-f', 'lavfi', '-i', side(920, 3.4), '-f', 'lavfi', '-i', 'sine=duration=6',
      '-filter_complex', '[0:v][1:v]concat[v]', '-map', '[v]', '-map', '2:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', cutSource,
    ], { timeoutMs: 60_000 });
    const jumps = await pictureJumps(cutSource, 0.55, 5);
    expect(jumps.map((j) => j.t)).toEqual([expect.closeTo(2.6, 2)]);

    const samples = await new SaliencySubjectDetector().detect({ filePath: cutSource, start: 0.55, duration: 5, fps: 2 });
    expect(samples.length).toBeGreaterThan(0);

    const cut = jumps[0].t;
    const face = (t: number, x: number) => ({ t, x, y: 0.3, w: 0.08, h: 0.2, confidence: 1 });
    const plan = planReframe({
      aspectRatio: '9:16', sourceWidth: 1280, sourceHeight: 720, start: 0.55, end: 5.55, sceneCuts: [cut],
      detections: [0.55, 1.05, 1.55, 2.05, 2.55].map((t) => face(t, 0.163)).concat([3.05, 3.55, 4.05, 4.55, 5.05].map((t) => face(t, 0.757))),
    });
    const outputPath = path.join(workDir, 'cut-out.mp4');
    await renderClip({
      inputPath: cutSource, outputPath, preset: 'ultrafast',
      spec: {
        clipId: 't', sourceKey: 't', start: 0.55, end: 5.55, aspectRatio: '9:16', reframe: plan, captions: [],
        captionStyle: getPresetConfig('minimal'), overlays: [], watermark: null, zoom: 1,
      },
    });
    const { runCommandBinary } = await import('@/video/process');
    const { stdout } = await runCommandBinary('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-ss', '1.5', '-t', '1.2', '-i', outputPath, '-vf', 'scale=64:36', '-pix_fmt', 'gray', '-f', 'rawvideo', '-',
    ], { timeoutMs: 60_000 });
    const frames = Math.floor(stdout.length / (64 * 36));
    expect(frames).toBeGreaterThan(30);
    for (let i = 0; i < frames; i++) {
      const row = [...stdout.subarray(i * 64 * 36 + 18 * 64, i * 64 * 36 + 19 * 64)];
      const lit = row.flatMap((v, x) => (v > 100 ? [x] : []));
      expect(lit.length, `frame ${i} lost the subject`).toBeGreaterThan(20);
      expect(Math.abs((lit[0] + lit[lit.length - 1]) / 2 - 31.5), `frame ${i} is off centre`).toBeLessThan(5);
    }
  }, 120_000);
});

describe.runIf(await hasFfmpeg())('caption overflow', () => {
  it('wraps an over-long caption instead of clipping the end off', async () => {
    // A single cue far wider than the frame at this font size. With ASS
    // WrapStyle 2 libass would run it off the edge and cut the tail; with
    // smart wrapping it flows onto further lines and stays inside the frame.
    const longText = 'Absolutely everything about this particular approach turned out to be completely wrong';

    const outputPath = path.join(workDir, 'clip-longcaption.mp4');
    await renderClip({
      inputPath: sourcePath,
      outputPath,
      preset: 'ultrafast',
      spec: {
        clipId: 't', sourceKey: 't', start: 0, end: 3,
        aspectRatio: '9:16',
        reframe: null,
        captions: [{ start: 0, end: 3, text: longText }],
        // No stroke or shadow, so the only bright pixels are the glyphs.
        captionStyle: {
          ...getPresetConfig('bold'),
          strokeWidth: 0,
          shadowBlur: 0,
          maxLines: 1,
          maxCharsPerLine: 200,
        },
        overlays: [], watermark: null, zoom: 1,
      },
    });

    // Sample the rendered frame and find which columns contain caption pixels.
    const { runCommandBinary } = await import('@/video/process');
    const { stdout } = await runCommandBinary('ffmpeg', [
      '-hide_banner', '-loglevel', 'error',
      '-ss', '1', '-i', outputPath,
      '-frames:v', '1', '-vf', 'scale=90:160', '-pix_fmt', 'gray', '-f', 'rawvideo', '-',
    ], { timeoutMs: 60_000 });

    const W = 90;
    const H = 160;
    const rowsWithText: number[] = [];
    let touchesLeftEdge = false;
    let touchesRightEdge = false;

    for (let y = 0; y < H; y++) {
      let bright = 0;
      for (let x = 0; x < W; x++) {
        if ((stdout[y * W + x] ?? 0) > 140) {
          bright++;
          if (x <= 1) touchesLeftEdge = true;
          if (x >= W - 2) touchesRightEdge = true;
        }
      }
      if (bright > 0) rowsWithText.push(y);
    }

    // The caption must actually be visible…
    expect(rowsWithText.length).toBeGreaterThan(0);
    // …must not bleed into the frame edges, which is what clipping looks like…
    expect(touchesLeftEdge, 'caption reaches the left edge — it is being clipped').toBe(false);
    expect(touchesRightEdge, 'caption reaches the right edge — it is being clipped').toBe(false);

    // …and must occupy several lines, proving it wrapped rather than ran off.
    const spanRows = rowsWithText[rowsWithText.length - 1] - rowsWithText[0];
    expect(spanRows, 'caption did not wrap onto multiple lines').toBeGreaterThan(6);
  }, 200_000);
});
