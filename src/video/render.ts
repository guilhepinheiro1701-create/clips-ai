/**
 * Clip rendering.
 *
 * Builds one ffmpeg filter graph that does the whole job in a single pass:
 *
 *   trim → animated crop (reframe) → scale/pad to the target canvas
 *        → burn ASS captions → text overlays → watermark → H.264 + AAC
 *
 * The animated crop is the interesting part. ffmpeg's `crop` filter accepts
 * expressions over `t`, so a keyframed crop path compiles into a nested
 * `if(lt(t,..), lerp, ...)` expression — real motion, evaluated per frame,
 * with no intermediate files.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { ASPECT_DIMENSIONS, type RenderSpec } from '@/types';
import { buildAssSubtitles } from '@/lib/captions/ass';
import { clamp, round } from '@/lib/utils';
import { windowAt } from './reframe';
import { runFfmpeg, type FfmpegProgress } from './ffmpeg';

/** ffmpeg expression characters that would break out of the filter string. */
function escapeFilterPath(p: string): string {
  // Windows drive colons and filter-graph specials must be escaped for filters.
  return p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'").replace(/\[/g, '\\[').replace(/\]/g, '\\]');
}

function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\\\'")
    .replace(/%/g, '\\%')
    .replace(/\r?\n/g, ' ');
}

/**
 * Compile a keyframed axis into an ffmpeg expression over `t`.
 *
 * Produces a right-folded chain of linear interpolations. `t` inside the filter
 * is *output* time (0 at the start of the trimmed clip), so keyframe times are
 * rebased before they get here.
 */
export function buildCropExpression(
  keyframes: Array<{ t: number; v: number }>,
  precision = 2,
): string {
  if (!keyframes.length) return '0';
  if (keyframes.length === 1) return String(round(keyframes[0].v, precision));

  const kfs = [...keyframes].sort((a, b) => a.t - b.t);

  // Build from the end backwards so each segment falls through to the next.
  let expr = String(round(kfs[kfs.length - 1].v, precision));

  for (let i = kfs.length - 2; i >= 0; i--) {
    const a = kfs[i];
    const b = kfs[i + 1];
    const span = round(b.t - a.t, 4);

    if (span <= 0.0001) continue;

    // Smoothstep between the two keyframes: p = (t-a)/span, eased.
    const p = `((t-${round(a.t, 4)})/${span})`;
    const eased = `(${p}*${p}*(3-2*${p}))`;
    const lerp = `(${round(a.v, precision)}+(${round(b.v - a.v, precision)})*${eased})`;

    expr = `if(lt(t,${round(b.t, 4)}),${lerp},${expr})`;
  }

  // Before the first keyframe, hold the first value.
  const first = kfs[0];
  return `if(lt(t,${round(first.t, 4)}),${round(first.v, precision)},${expr})`;
}

export interface RenderOptions {
  /** Local path to the source video. */
  inputPath: string;
  outputPath: string;
  spec: RenderSpec;
  /** Local path to the watermark image, if any. */
  watermarkPath?: string | null;
  onProgress?: (p: FfmpegProgress) => void;
  signal?: AbortSignal;
  /** ffmpeg preset — faster for previews, slower for exports. */
  preset?: 'ultrafast' | 'veryfast' | 'fast' | 'medium';
  crf?: number;
}

export interface RenderResult {
  outputPath: string;
  durationSec: number;
  width: number;
  height: number;
}

export async function renderClip(options: RenderOptions): Promise<RenderResult> {
  const { inputPath, outputPath, spec, watermarkPath, onProgress, signal, preset = 'veryfast', crf = 21 } = options;

  const duration = Math.max(0.2, spec.end - spec.start);
  const target = ASPECT_DIMENSIONS[spec.aspectRatio] ?? ASPECT_DIMENSIONS['9:16'];
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-render-'));

  try {
    const filters: string[] = [];
    let label = '0:v';

    // --- 1. Reframe -------------------------------------------------------
    const plan = spec.reframe;
    if (plan && plan.keyframes.length) {
      // Rebase keyframe times to output time and sample the smoothed path so
      // the expression matches what the browser preview interpolates.
      const sampleCount = clamp(Math.round(duration * 2), 2, 90);
      const xs: Array<{ t: number; v: number }> = [];
      const ys: Array<{ t: number; v: number }> = [];

      for (let i = 0; i < sampleCount; i++) {
        const outT = (duration * i) / (sampleCount - 1);
        const w = windowAt(plan, spec.start + outT);
        xs.push({ t: round(outT, 3), v: w.x });
        ys.push({ t: round(outT, 3), v: w.y });
      }

      const cw = plan.keyframes[0].w;
      const ch = plan.keyframes[0].h;
      const isStatic = xs.every((p) => p.v === xs[0].v) && ys.every((p) => p.v === ys[0].v);

      if (isStatic) {
        filters.push(`[${label}]crop=${cw}:${ch}:${xs[0].v}:${ys[0].v}[cropped]`);
      } else {
        const xExpr = buildCropExpression(xs);
        const yExpr = buildCropExpression(ys);
        filters.push(`[${label}]crop=w=${cw}:h=${ch}:x='${xExpr}':y='${yExpr}'[cropped]`);
      }
      label = 'cropped';
    }

    // --- 2. Zoom ----------------------------------------------------------
    const zoom = clamp(spec.zoom || 1, 1, 3);
    if (zoom > 1.001) {
      // Crop inwards by 1/zoom around the centre, then let the scale below
      // blow it back up to the canvas size.
      filters.push(
        `[${label}]crop=w='iw/${zoom.toFixed(4)}':h='ih/${zoom.toFixed(4)}':x='(iw-ow)/2':y='(ih-oh)/2'[zoomed]`,
      );
      label = 'zoomed';
    }

    // --- 3. Fit to the output canvas -------------------------------------
    // `increase` + centre crop guarantees the frame is filled with no bars,
    // which is what every short-form platform expects.
    filters.push(
      `[${label}]scale=${target.width}:${target.height}:force_original_aspect_ratio=increase:flags=bicubic,` +
        `crop=${target.width}:${target.height},setsar=1,fps=30[canvas]`,
    );
    label = 'canvas';

    // --- 4. Captions ------------------------------------------------------
    if (spec.captions.length) {
      const ass = buildAssSubtitles(spec.captions, spec.captionStyle, {
        aspectRatio: spec.aspectRatio,
        width: target.width,
        height: target.height,
      });
      const assPath = path.join(workDir, 'captions.ass');
      await writeFile(assPath, ass, 'utf8');
      filters.push(`[${label}]ass='${escapeFilterPath(assPath)}'[captioned]`);
      label = 'captioned';
    }

    // --- 5. Text overlays -------------------------------------------------
    spec.overlays.forEach((overlay, i) => {
      if (!overlay.text.trim()) return;
      const fontSize = Math.round(clamp(overlay.fontSize, 8, 400));
      const x = `(w-text_w)*${clamp(overlay.x, 0, 1).toFixed(4)}`;
      const y = `(h-text_h)*${clamp(overlay.y, 0, 1).toFixed(4)}`;
      const parts = [
        `text='${escapeDrawtext(overlay.text)}'`,
        `fontsize=${fontSize}`,
        `fontcolor=${overlay.color.replace('#', '0x')}`,
        `x=${x}`,
        `y=${y}`,
        `enable='between(t,${round(overlay.start, 3)},${round(overlay.end, 3)})'`,
        'borderw=2',
        'bordercolor=0x000000@0.7',
      ];
      if (overlay.backgroundColor && overlay.backgroundColor !== 'transparent') {
        parts.push('box=1', `boxcolor=${overlay.backgroundColor.replace('#', '0x')}@0.75`, 'boxborderw=12');
      }
      const next = `overlay${i}`;
      filters.push(`[${label}]drawtext=${parts.join(':')}[${next}]`);
      label = next;
    });

    // --- 6. Watermark -----------------------------------------------------
    const inputs = ['-ss', String(spec.start), '-t', String(duration), '-i', inputPath];
    if (spec.watermark && watermarkPath) {
      inputs.push('-i', watermarkPath);
      const scale = clamp(spec.watermark.scale, 0.02, 0.5);
      const opacity = clamp(spec.watermark.opacity, 0, 1);
      const margin = Math.round(target.width * 0.04);

      const positions: Record<string, string> = {
        'top-left': `${margin}:${margin}`,
        'top-right': `W-w-${margin}:${margin}`,
        'bottom-left': `${margin}:H-h-${margin}`,
        'bottom-right': `W-w-${margin}:H-h-${margin}`,
        center: '(W-w)/2:(H-h)/2',
      };
      const pos = positions[spec.watermark.position] ?? positions['bottom-right'];

      filters.push(
        `[1:v]scale=${Math.round(target.width * scale)}:-1,format=rgba,colorchannelmixer=aa=${opacity.toFixed(3)}[wm]`,
      );
      filters.push(`[${label}][wm]overlay=${pos}:format=auto[watermarked]`);
      label = 'watermarked';
    }

    filters.push(`[${label}]format=yuv420p[vout]`);

    const args = [
      ...inputs,
      '-filter_complex', filters.join(';'),
      '-map', '[vout]',
      // The source may have no audio track; `?` makes the mapping optional.
      '-map', '0:a?',
      '-c:v', 'libx264',
      '-preset', preset,
      '-crf', String(crf),
      '-profile:v', 'high',
      '-level', '4.1',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-ar', '48000',
      '-ac', '2',
      '-shortest',
      outputPath,
    ];

    await runFfmpeg(args, {
      signal,
      totalDurationSec: duration,
      onProgress,
      timeoutMs: 2 * 60 * 60 * 1000,
    });

    return { outputPath, durationSec: duration, width: target.width, height: target.height };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Render a poster frame for a finished clip, cropped and reframed exactly the
 * way the video is, so the thumbnail matches what the viewer will see.
 */
export async function renderPoster(options: {
  inputPath: string;
  outputPath: string;
  spec: RenderSpec;
  timeSec: number;
  signal?: AbortSignal;
}): Promise<void> {
  const { inputPath, outputPath, spec, timeSec, signal } = options;
  const target = ASPECT_DIMENSIONS[spec.aspectRatio] ?? ASPECT_DIMENSIONS['9:16'];
  const absoluteTime = clamp(spec.start + timeSec, spec.start, Math.max(spec.start, spec.end - 0.05));

  const filters: string[] = [];
  let label = '0:v';

  if (spec.reframe?.keyframes.length) {
    const w = windowAt(spec.reframe, absoluteTime);
    filters.push(`[${label}]crop=${w.w}:${w.h}:${w.x}:${w.y}[cropped]`);
    label = 'cropped';
  }

  filters.push(
    `[${label}]scale=${Math.round(target.width / 2)}:${Math.round(target.height / 2)}:force_original_aspect_ratio=increase:flags=bicubic,` +
      `crop=${Math.round(target.width / 2)}:${Math.round(target.height / 2)}[out]`,
  );

  await runFfmpeg(
    [
      '-ss', String(absoluteTime),
      '-i', inputPath,
      '-filter_complex', filters.join(';'),
      '-map', '[out]',
      '-frames:v', '1',
      '-q:v', '3',
      outputPath,
    ],
    { signal, timeoutMs: 120_000 },
  );
}
