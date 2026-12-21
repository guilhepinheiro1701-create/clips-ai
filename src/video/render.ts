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
import { buildAudioFilter, measureLoudness, resolveAudioSettings } from './audio-chain';
import { gameCrop, resolveLayout, splitPanels } from '@/lib/layout';
import {
  clipRemovals,
  joinTimes,
  keptSegments,
  outputDuration,
  remapCues,
  remapOverlays,
  remapZoomKeyframes,
  toOutputTime,
  toSourceTime,
  type TimeRange,
} from '@/lib/pauses';
import { zoomAt } from '@/ai/zoom';
import { ZOOM_ANCHOR_Y } from '@/lib/zoom-curve';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ASPECT_DIMENSIONS, type AspectRatio, type CaptionCue, type CaptionStyleConfig, type RenderSpec } from '@/types';
import { buildAssSubtitles } from '@/lib/captions/ass';
import { clamp, round } from '@/lib/utils';
import { OVERLAY_FONT_BOX, overlayFontFile, overlayLineTop, overlayLines, overlayPadding } from '@/lib/overlay-text';
import { windowAt } from './reframe';
import { drawtextFeatures, probeMedia, runFfmpeg, type FfmpegProgress } from './ffmpeg';
import { musicGainExpression, musicSpeechRanges } from '@/lib/music';
import { SFX_FILES, sfxInOutput } from '@/lib/sfx';
import { encoderArgs, markHardwareFailed, pickEncoder, type VideoEncoder } from './encoder';
import { CommandCancelledError } from './process';

/** ffmpeg expression characters that would break out of the filter string. */
function escapeFilterPath(p: string): string {
  // Windows drive colons and filter-graph specials must be escaped for filters.
  return p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'").replace(/\[/g, '\\[').replace(/\]/g, '\\]');
}

function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    // The value sits inside text='…', where no escape of a straight quote
    // survives both filtergraph levels ("ETO'O" broke the whole render), so
    // it becomes the typographic one, which reads the same on screen.
    .replace(/'/g, '’')
    .replace(/%/g, '\\%')
    .replace(/\r?\n/g, ' ');
}

/**
 * Picks the piece whose span holds `variable`: each piece applies until its
 * `until` time, the last one for ever. The ifs form a balanced tree rather
 * than a chain, because ffmpeg's expression parser gives up past a few dozen
 * nested levels: a hand-made zoom with forty keyframes failed the render
 * ("Missing ')' or too many args").
 */
function ifTree(variable: string, pieces: Array<{ until: number; expr: string }>): string {
  const tree = (lo: number, hi: number): string => {
    if (lo === hi) return pieces[lo].expr;
    const mid = (lo + hi) >> 1;
    return `if(lt(${variable},${pieces[mid].until}),${tree(lo, mid)},${tree(mid + 1, hi)})`;
  };
  return tree(0, pieces.length - 1);
}

/**
 * A zoom factor as an ffmpeg expression over `it`, the input timestamp.
 *
 * Mirrors buildCropExpression but eases each segment instead of moving
 * linearly: a punch that starts and stops abruptly reads as a glitch rather
 * than as a camera move. The smoothstep here is the same curve the planner's
 * zoomAt uses, so the preview and the render agree.
 */
export function buildZoomExpression(
  keyframes: Array<{ t: number; z: number }>,
  precision = 4,
): string {
  if (!keyframes.length) return '1';
  if (keyframes.length === 1) return String(round(keyframes[0].z, precision));

  const kfs = [...keyframes].sort((a, b) => a.t - b.t);
  // One piece per span (ending at `until`), then the last value for ever.
  const pieces: Array<{ until: number; expr: string }> = [];
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    const span = round(b.t - a.t, 4);
    if (span <= 0.0001) continue;

    const from = round(a.z, precision);
    const delta = round(b.z - a.z, precision);
    // p = (it - a.t) / span, eased with p*p*(3-2p).
    const p = `((it-${round(a.t, 4)})/${span})`;
    const eased = `(${p}*${p}*(3-2*${p}))`;
    pieces.push({ until: round(b.t, 4), expr: delta === 0 ? String(from) : `${from}+${delta}*${eased}` });
  }
  pieces.push({ until: Infinity, expr: String(round(kfs[kfs.length - 1].z, precision)) });

  return ifTree('it', pieces);
}

/**
 * Compile a keyframed axis into an ffmpeg expression over `t`.
 *
 * Eased interpolation between keyframes, holding the first value before them
 * and the last after. `t` inside the filter is *output* time (0 at the start
 * of the trimmed clip), so keyframe times are rebased before they get here.
 */
export function buildCropExpression(
  keyframes: Array<{ t: number; v: number }>,
  precision = 2,
): string {
  if (!keyframes.length) return '0';
  if (keyframes.length === 1) return String(round(keyframes[0].v, precision));

  const kfs = [...keyframes].sort((a, b) => a.t - b.t);
  const first = kfs[0];
  // Before the first keyframe, hold the first value.
  const pieces: Array<{ until: number; expr: string }> = [
    { until: round(first.t, 4), expr: String(round(first.v, precision)) },
  ];
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    const span = round(b.t - a.t, 4);
    if (span <= 0.0001) continue;

    // Smoothstep between the two keyframes: p = (t-a)/span, eased.
    const p = `((t-${round(a.t, 4)})/${span})`;
    const eased = `(${p}*${p}*(3-2*${p}))`;
    pieces.push({
      until: round(b.t, 4),
      expr: `(${round(a.v, precision)}+(${round(b.v - a.v, precision)})*${eased})`,
    });
  }
  pieces.push({ until: Infinity, expr: String(round(kfs[kfs.length - 1].v, precision)) });
  return ifTree('t', pieces);
}

export interface RenderOptions {
  /** Local path to the source video. */
  inputPath: string;
  outputPath: string;
  spec: RenderSpec;
  /** Local path to the watermark image, if any. */
  watermarkPath?: string | null;
  /** Local path to the music track of `spec.music`, if any. */
  musicPath?: string | null;
  /** Folder holding the sound effects' sfx/ (public/ by default). */
  sfxDir?: string;
  onProgress?: (p: FfmpegProgress) => void;
  signal?: AbortSignal;
  /** ffmpeg preset — faster for previews, slower for exports. */
  preset?: 'ultrafast' | 'veryfast' | 'fast' | 'medium';
  crf?: number;
  /**
   * The source's own dimensions. Only needed for an animated zoom, which has
   * to declare its output size; without them the zoom falls back to the
   * constant crop.
   */
  sourceWidth?: number;
  sourceHeight?: number;
}

export interface RenderResult {
  outputPath: string;
  durationSec: number;
  width: number;
  height: number;
}

/** `select` expression keeping everything outside the removed ranges. */
function keepExpression(duration: number, removed: TimeRange[]): string {
  return keptSegments(duration, removed)
    .map((k) => `between(t,${round(k.start, 3)},${round(k.end, 3)})`)
    .join('+');
}

/** Volume 0 at each join, back to 1 within 8 ms either side. */
function joinDuckExpression(joins: number[]): string {
  if (!joins.length) return '1';
  const distance = joins.reduce<string>(
    (acc, j) => (acc ? `min(${acc},abs(t-${round(j, 4)}))` : `abs(t-${round(j, 4)})`),
    '',
  );
  return `min(1,${distance}/0.008)`;
}

export async function renderClip(options: RenderOptions): Promise<RenderResult> {
  const { inputPath, outputPath, spec, watermarkPath, onProgress, signal, preset = 'veryfast', crf = 20 } = options;
  // 60 fps only for a 60 fps source (see rendering.ts); everything below runs at this rate.
  const fps = spec.fps === 60 ? 60 : 30;

  const duration = Math.max(0.2, spec.end - spec.start);
  // Pauses cut out of the clip, in clip seconds. Everything placed on the
  // timeline — crop path, zoom, captions, overlays — is mapped onto the
  // shorter output that is left, which is `outDuration` long.
  const removed = spec.pauses?.enabled ? clipRemovals(spec.pauses.ranges ?? [], spec.start, spec.end) : [];
  const outDuration = removed.length ? outputDuration(duration, removed) : duration;
  const sourceAt = (outT: number) => (removed.length ? toSourceTime(outT, removed) : outT);
  const target = ASPECT_DIMENSIONS[spec.aspectRatio] ?? ASPECT_DIMENSIONS['9:16'];
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-render-'));

  try {
    const filters: string[] = [];
    let label = '0:v';
    // What the frame measures at this point in the chain. The reframe crop
    // changes it, and zoompan has to be told its output size explicitly.
    let frameWidth = options.sourceWidth ?? spec.sourceWidth ?? 0;
    let frameHeight = options.sourceHeight ?? spec.sourceHeight ?? 0;

    // --- 0. Layout -------------------------------------------------------
    // A split layout renders two panels from one source: the webcam on its
    // own, and the game in the remaining space. The source is split into two
    // streams here and stacked back together at the canvas stage.
    const plan = spec.reframe;
    const srcW = options.sourceWidth ?? spec.sourceWidth ?? plan?.sourceWidth ?? 0;
    const srcH = options.sourceHeight ?? spec.sourceHeight ?? plan?.sourceHeight ?? 0;
    const layout = resolveLayout(spec.layout, spec.aspectRatio, srcW, srcH);
    const panels = layout.kind === 'split' ? splitPanels(layout, spec.aspectRatio) : null;

    // --- 0b. Pauses -------------------------------------------------------
    // Cut first, so every later filter sees output time. The rate is fixed
    // before `select` for the same reason as around zoompan: timestamps are
    // regenerated from the frame count, which only works at a known rate.
    if (removed.length) {
      filters.push(`[${label}]fps=${fps},select='${keepExpression(duration, removed)}',setpts=N/${fps}/TB[trimmed]`);
      label = 'trimmed';
    }

    // --- 0c. Wide shots ---------------------------------------------------
    // Spans the plan shows whole: an untouched copy of the frame is kept
    // aside here and laid over the cropped canvas during those spans (step 3b).
    const wide = (plan?.wide ?? [])
      .map((w) => ({
        start: toOutputTime(clamp(w.start - spec.start, 0, duration), removed),
        end: toOutputTime(clamp(w.end - spec.start, 0, duration), removed),
        fill: Boolean(w.fill),
        centerX: clamp(w.centerX ?? 0.5, 0, 1),
        box: w.box,
      }))
      .filter((w) => w.end - w.start > 0.05)
      .slice(0, 12);
    if (wide.length) {
      filters.push(`[${label}]split=2[framesrc][widesrc]`);
      label = 'framesrc';
    }

    // --- 1. Reframe -------------------------------------------------------
    if (layout.kind === 'split' && panels) {
      filters.push(`[${label}]split=2[gamesrc][camsrc]`);
      label = 'gamesrc';

      // Same centre path as the full-frame crop, in a squatter window.
      const sampleCount = plan?.keyframes.length ? clamp(Math.round(outDuration * 2), 2, 90) : 1;
      const xs: Array<{ t: number; v: number }> = [];
      let crop = gameCrop(srcW, srcH, panels, srcW / 2, layout.cam);
      for (let i = 0; i < sampleCount; i++) {
        const outT = sampleCount > 1 ? (outDuration * i) / (sampleCount - 1) : 0;
        const centre = plan?.keyframes.length
          ? (() => {
              const w = windowAt(plan, spec.start + sourceAt(outT));
              return w.x + w.w / 2;
            })()
          : srcW / 2;
        crop = gameCrop(srcW, srcH, panels, centre, layout.cam);
        xs.push({ t: round(outT, 3), v: crop.x });
      }
      frameWidth = crop.w;
      frameHeight = crop.h;

      if (xs.every((p) => p.v === xs[0].v)) {
        filters.push(`[${label}]crop=${crop.w}:${crop.h}:${xs[0].v}:${crop.y}[cropped]`);
      } else {
        filters.push(`[${label}]crop=w=${crop.w}:h=${crop.h}:x='${buildCropExpression(xs)}':y=${crop.y}[cropped]`);
      }
      label = 'cropped';
    } else if (plan && plan.keyframes.length) {
      // Rebase keyframe times to output time and sample the smoothed path so
      // the expression matches what the browser preview interpolates.
      const sampleCount = clamp(Math.round(outDuration * 2), 2, 90);
      const xs: Array<{ t: number; v: number }> = [];
      const ys: Array<{ t: number; v: number }> = [];

      for (let i = 0; i < sampleCount; i++) {
        const outT = (outDuration * i) / (sampleCount - 1);
        const w = windowAt(plan, spec.start + sourceAt(outT));
        xs.push({ t: round(outT, 3), v: w.x });
        ys.push({ t: round(outT, 3), v: w.y });
      }

      const cw = plan.keyframes[0].w;
      const ch = plan.keyframes[0].h;
      frameWidth = cw;
      frameHeight = ch;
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
    const plannedKeys = spec.autoZoom?.keyframes ?? [];
    const autoKeys = removed.length
      ? remapZoomKeyframes(plannedKeys, removed, (t) => zoomAt({ keyframes: plannedKeys, punches: [], coverage: 0 }, t))
      : plannedKeys;
    const animated = autoKeys.length > 1 && autoKeys.some((k) => Math.abs(k.z - autoKeys[0].z) > 0.005);

    if (animated && frameWidth > 0 && frameHeight > 0) {
      // `crop` fixes its output size when the filter is built, so a zoom that
      // changes over time cannot be a crop — the frame would have to resize
      // mid-stream. zoompan exists for exactly this: it renders a moving
      // window into a fixed output.
      const zExpr = buildZoomExpression(autoKeys);

      // The `fps` before and the `setpts` after are not decoration. zoompan
      // emits one frame per frame it is given and stamps them at its declared
      // rate, so if the two disagree the clip is silently stretched or
      // squashed against its own audio. Worse, the timestamps it produces make
      // a downstream `fps` filter duplicate frames without bound: measured
      // here, an eight-second clip came out as 3403 seconds and took seven
      // minutes to encode. Normalising the rate going in makes the 1:1 output
      // match, and regenerating timestamps on the way out gives the rest of
      // the chain something sane to read.
      filters.push(
        `[${label}]fps=${fps},zoompan=z='${zExpr}':x='iw/2-(iw/zoom/2)':y='(ih-ih/zoom)*${ZOOM_ANCHOR_Y}':` +
          `d=1:s=${frameWidth}x${frameHeight}:fps=${fps},setpts=N/FRAME_RATE/TB[zoomed]`,
      );
      label = 'zoomed';
    } else {
      const zoom = clamp(spec.zoom || 1, 1, 3);
      if (zoom > 1.001) {
        // Crop inwards by 1/zoom around the face line (ZOOM_ANCHOR_Y), then
        // let the scale below blow it back up to the canvas size.
        filters.push(
          `[${label}]crop=w='iw/${zoom.toFixed(4)}':h='ih/${zoom.toFixed(4)}':x='(iw-ow)/2':y='(ih-oh)*${ZOOM_ANCHOR_Y}'[zoomed]`,
        );
        label = 'zoomed';
      }
    }

    // --- 3. Fit to the output canvas -------------------------------------
    // `increase` + centre crop guarantees the frame is filled with no bars,
    // which is what every short-form platform expects.
    if (layout.kind === 'split' && panels) {
      const { cam } = layout;
      filters.push(
        `[${label}]scale=${panels.width}:${panels.gameHeight}:force_original_aspect_ratio=increase:flags=lanczos,` +
          `crop=${panels.width}:${panels.gameHeight},setsar=1,fps=${fps}[gamepanel]`,
      );
      // The cam is cropped exactly and scaled to *cover* its panel: a webcam
      // is rarely the panel's shape, and bars around a face look unfinished.
      filters.push(
        `[camsrc]crop=${cam.w}:${cam.h}:${cam.x}:${cam.y},` +
          `scale=${panels.width}:${panels.camHeight}:force_original_aspect_ratio=increase:flags=lanczos,` +
          `crop=${panels.width}:${panels.camHeight},setsar=1,fps=${fps}[campanel]`,
      );
      filters.push(
        layout.camPosition === 'top'
          ? `[campanel][gamepanel]vstack=inputs=2[canvas]`
          : `[gamepanel][campanel]vstack=inputs=2[canvas]`,
      );
    } else {
      filters.push(
        `[${label}]scale=${target.width}:${target.height}:force_original_aspect_ratio=increase:flags=lanczos,` +
          `crop=${target.width}:${target.height},setsar=1,fps=${fps}[canvas]`,
      );
    }
    label = 'canvas';

    // --- 3b. Wide and full-frame shots ----------------------------------
    // Inside each span the canvas is replaced by the whole frame: fitted to
    // the width over a blurred fill of itself (a wide shot, to show everyone),
    // or filling the canvas around centerX (for a stream that switched to a
    // full-screen camera, where the split layout has nothing to show).
    if (wide.length) {
      const { width: W, height: H } = target;
      const names = wide.map((_, i) => `ws${i}`);
      filters.push(wide.length > 1 ? `[widesrc]split=${wide.length}${names.map((n) => `[${n}]`).join('')}` : `[widesrc]null[ws0]`);
      wide.forEach((w, i) => {
        const shot = `shot${i}`;
        const box = w.box
          ? `crop=w='trunc(iw*${round(w.box.w, 4)}/2)*2':h='trunc(ih*${round(w.box.h, 4)}/2)*2':x='iw*${round(w.box.x, 4)}':y='ih*${round(w.box.y, 4)}',`
          : '';
        if (w.fill) {
          filters.push(
            `[ws${i}]${box}scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,` +
              `crop=${W}:${H}:x='(iw-${W})*${round(w.centerX, 4)}':y=0,setsar=1,fps=${fps}[${shot}]`,
          );
        } else {
          filters.push(`[ws${i}]${box}split=2[wb${i}][wf${i}]`);
          filters.push(
            `[wb${i}]scale=${W}:${H}:force_original_aspect_ratio=increase:flags=bilinear,crop=${W}:${H},boxblur=24:2,setsar=1,fps=${fps}[wbo${i}]`,
          );
          filters.push(`[wf${i}]scale=${W}:-2:flags=lanczos,setsar=1,fps=${fps}[wfo${i}]`);
          filters.push(`[wbo${i}][wfo${i}]overlay=x=0:y=(H-h)/2[${shot}]`);
        }
        const next = `withshot${i}`;
        filters.push(`[${label}][${shot}]overlay=x=0:y=0:enable='between(t,${round(w.start, 3)},${round(w.end, 3)})'[${next}]`);
        label = next;
      });
    }

    // --- 4. Captions ------------------------------------------------------
    const captions = remapCues(spec.captions, removed);
    if (captions.length) {
      const ass = buildAssSubtitles(captions, spec.captionStyle, {
        aspectRatio: spec.aspectRatio,
        width: target.width,
        height: target.height,
      });
      const assPath = path.join(workDir, 'captions.ass');
      await writeFile(assPath, ass, 'utf8');
      // The editor's fonts, from the same files (public/fonts/captions).
      const fonts = captionFontsDir();
      filters.push(
        `[${label}]ass='${escapeFilterPath(assPath)}'${fonts ? `:fontsdir='${escapeFilterPath(fonts)}'` : ''}[captioned]`,
      );
      label = 'captioned';
    }

    // --- 5. Text overlays -------------------------------------------------
    // Drawn by the editor's rules (src/lib/overlay-text.ts): bundled Inter,
    // (x, y) the centre of the block, one drawtext per line so the lines are
    // the ones in the text and each gets its own box, as in the preview.
    const overlayFonts = captionFontsDir();
    const drawtext = spec.overlays.length ? await drawtextFeatures() : { fontAlign: false };
    let overlayIndex = 0;
    for (const overlay of remapOverlays(spec.overlays, removed)) {
      const lines = overlayLines(overlay);
      if (!lines.length) continue;
      const fontSize = Math.round(clamp(overlay.fontSize, 8, 400));
      const fontBox = fontSize * OVERLAY_FONT_BOX;
      const pad = overlayPadding(fontSize);
      const fontFile = overlayFonts ? path.join(overlayFonts, overlayFontFile(overlay.fontWeight)) : null;
      const boxed = overlay.backgroundColor && overlay.backgroundColor !== 'transparent';
      lines.forEach((line, row) => {
        const top = round(overlayLineTop(fontSize, lines.length, row), 2);
        const parts = [
          ...(fontFile && existsSync(fontFile) ? [`fontfile='${escapeFilterPath(fontFile)}'`] : []),
          `text='${escapeDrawtext(line)}'`,
          `fontsize=${fontSize}`,
          `fontcolor=${overlay.color.replace('#', '0x')}`,
          `x=w*${clamp(overlay.x, 0, 1).toFixed(4)}-text_w/2`,
          // With y_align=font, y is the top of the font's box: every line the
          // same height whatever its letters. Older ffmpeg centres the glyphs.
          drawtext.fontAlign
            ? `y=h*${clamp(overlay.y, 0, 1).toFixed(4)}+(${top})`
            : `y=h*${clamp(overlay.y, 0, 1).toFixed(4)}+(${top})+(${round(fontBox, 2)}-text_h)/2`,
          ...(drawtext.fontAlign ? ['y_align=font'] : []),
          `enable='between(t,${round(overlay.start, 3)},${round(overlay.end, 3)})'`,
          'borderw=2',
          'bordercolor=0x000000@0.7',
        ];
        if (boxed) {
          parts.push(
            'box=1',
            `boxcolor=${overlay.backgroundColor.replace('#', '0x')}@0.75`,
            drawtext.fontAlign ? `boxborderw=${pad.v}|${pad.h}` : `boxborderw=${pad.v}`,
          );
        }
        const next = `overlay${overlayIndex++}`;
        filters.push(`[${label}]drawtext=${parts.join(':')}[${next}]`);
        label = next;
      });
    }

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

    // --- 7. Audio ---------------------------------------------------------
    // A plain -af rather than part of the filter graph: with the stream mapped
    // as optional below, a source with no audio track still renders, where a
    // [0:a] label in the graph would fail the whole command.
    const audio = resolveAudioSettings(spec.audio);
    const measured =
      audio.normalize
        ? await measureLoudness({ inputPath, start: spec.start, duration, settings: audio, signal })
        : null;
    const chain = buildAudioFilter(audio, outDuration, measured);
    const audioFilter = removed.length
      ? [
          `aselect='${keepExpression(duration, removed)}'`,
          'asetpts=N/SR/TB',
          // A hard join in a waveform clicks. Ducking a few milliseconds
          // either side of each join removes it; small frames are what let
          // a per-frame volume move that fast.
          'asetnsamples=n=64:p=0',
          `volume=eval=frame:volume='${joinDuckExpression(joinTimes(removed))}'`,
          ...(chain ? [chain] : []),
        ].join(',')
      : chain;

    // --- 7b. Music --------------------------------------------------------
    // Under the voice, dipping where the words are (src/lib/music.ts — the
    // editor plays the same curve). The voice chain above runs first, so the
    // clip's loudness is set by the voice and the music sits under it.
    // The first audio track only. `0:a?` would map every one, and iPhone
    // files carry a spatial-audio track ffmpeg cannot decode ("Decoder
    // (codec none) not found"), which fails the whole render.
    let audioMap = ['-map', '0:a:0?', ...(audioFilter ? ['-af', audioFilter] : [])];
    // What goes under the voice: the music bed and the sound effects.
    const beds: string[] = [];
    if (spec.music && options.musicPath) {
      const musicInput = inputs.filter((a) => a === '-i').length;
      inputs.push('-stream_loop', '-1', '-ss', String(round(spec.music.offsetSec, 3)), '-i', options.musicPath);
      const speech = musicSpeechRanges(spec.music.speech, removed);
      const gain = musicGainExpression(spec.music, speech, outDuration);
      filters.push(
        `[${musicInput}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=duration=${round(outDuration, 3)},asetpts=N/SR/TB,` +
          `volume=eval=frame:volume='${gain}'[music]`,
      );
      beds.push('[music]');
    }
    // --- 7c. Sound effects (src/lib/sfx.ts — the editor plays the same) ---
    const sfxDir = options.sfxDir ?? path.join(process.cwd(), 'public');
    // A missing sound file costs that sound, never the render.
    const sfx = sfxInOutput(spec.sfx ?? [], removed).filter(
      (e) => e.t < outDuration - 0.05 && existsSync(path.join(sfxDir, SFX_FILES[e.sound])),
    );
    if (sfx.length) {
      sfx.forEach((event, i) => {
        const input = inputs.filter((a) => a === '-i').length;
        inputs.push('-i', path.join(sfxDir, SFX_FILES[event.sound]));
        const ms = Math.round(event.t * 1000);
        filters.push(
          `[${input}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${event.gainDb}dB,adelay=${ms}|${ms}[sfx${i}]`,
        );
        beds.push(`[sfx${i}]`);
      });
    }
    if (beds.length) {
      const hasVoice = (await probeMedia(inputPath, { signal }).catch(() => null))?.hasAudio ?? false;
      if (hasVoice) {
        filters.push(`[0:a:0]${audioFilter ?? 'anull'},aresample=48000,aformat=channel_layouts=stereo[voice]`);
        // normalize=0: amix would otherwise lower everything; the limiter
        // catches the rare peak where a loud word meets a beat or a whoosh.
        // duration=first: the voice sets the length, not a looping bed.
        filters.push(
          `[voice]${beds.join('')}amix=inputs=${beds.length + 1}:duration=first:normalize=0,alimiter=limit=0.95:level=0[aout]`,
        );
      } else if (beds.length === 1) {
        filters.push(`${beds[0]}anull[aout]`);
      } else {
        // No voice to set the length: the music, or failing that the longest effect, does.
        filters.push(`${beds.join('')}amix=inputs=${beds.length}:duration=longest:normalize=0,alimiter=limit=0.95:level=0[aout]`);
      }
      audioMap = ['-map', '[aout]'];
    }

    const argsFor = (encoder: VideoEncoder) => [
      ...inputs,
      '-filter_complex', filters.join(';'),
      '-map', '[vout]',
      // The source may have no audio track; `?` makes the mapping optional.
      ...audioMap,
      ...encoderArgs(encoder, { quality: 'final', crf, preset }),
      '-movflags', '+faststart',
      '-c:a', 'aac',
      // Platforms re-encode what they are given; a richer source survives it.
      '-b:a', '192k',
      '-ar', '48000',
      '-ac', '2',
      '-shortest',
      outputPath,
    ];

    const encoder = await pickEncoder();
    const run = (enc: VideoEncoder) =>
      runFfmpeg(argsFor(enc), { signal, totalDurationSec: outDuration, onProgress, timeoutMs: 2 * 60 * 60 * 1000 });
    try {
      await run(encoder);
    } catch (err) {
      // A GPU that passed the probe can still fail on a real clip (driver,
      // memory, a busy card). The CPU always works: render again there.
      if (encoder === 'libx264' || err instanceof CommandCancelledError || signal?.aborted) throw err;
      markHardwareFailed();
      await run('libx264');
    }

    return { outputPath, durationSec: outDuration, width: target.width, height: target.height };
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
  // `timeSec` is a moment in the finished clip; with pauses cut out, that is
  // later in the source than it looks.
  const removed = spec.pauses?.enabled ? clipRemovals(spec.pauses.ranges ?? [], spec.start, spec.end) : [];
  const absoluteTime = clamp(
    spec.start + toSourceTime(timeSec, removed),
    spec.start,
    Math.max(spec.start, spec.end - 0.05),
  );

  const filters: string[] = [];
  let label = '0:v';

  const srcW = spec.sourceWidth ?? spec.reframe?.sourceWidth ?? 0;
  const srcH = spec.sourceHeight ?? spec.reframe?.sourceHeight ?? 0;
  const layout = resolveLayout(spec.layout, spec.aspectRatio, srcW, srcH);

  if (layout.kind === 'split') {
    // The thumbnail has to show the layout the clip plays in, or a split clip
    // is advertised with a full-frame picture of the stream.
    const panels = splitPanels(layout, spec.aspectRatio);
    const centre = spec.reframe?.keyframes.length
      ? (() => {
          const w = windowAt(spec.reframe!, absoluteTime);
          return w.x + w.w / 2;
        })()
      : srcW / 2;
    const game = gameCrop(srcW, srcH, panels, centre, layout.cam);
    const half = (n: number) => Math.max(2, Math.round(n / 4) * 2);
    const { cam } = layout;
    filters.push(`[0:v]split=2[g][c]`);
    filters.push(
      `[g]crop=${game.w}:${game.h}:${game.x}:${game.y},scale=${half(panels.width)}:${half(panels.gameHeight)}:` +
        `force_original_aspect_ratio=increase:flags=bicubic,crop=${half(panels.width)}:${half(panels.gameHeight)}[gp]`,
    );
    filters.push(
      `[c]crop=${cam.w}:${cam.h}:${cam.x}:${cam.y},scale=${half(panels.width)}:${half(panels.camHeight)}:` +
        `force_original_aspect_ratio=increase:flags=bicubic,crop=${half(panels.width)}:${half(panels.camHeight)}[cp]`,
    );
    filters.push(layout.camPosition === 'top' ? `[cp][gp]vstack=inputs=2[out]` : `[gp][cp]vstack=inputs=2[out]`);
  } else {
    if (spec.reframe?.keyframes.length) {
      const w = windowAt(spec.reframe, absoluteTime);
      filters.push(`[${label}]crop=${w.w}:${w.h}:${w.x}:${w.y}[cropped]`);
      label = 'cropped';
    }

    filters.push(
      `[${label}]scale=${Math.round(target.width / 2)}:${Math.round(target.height / 2)}:force_original_aspect_ratio=increase:flags=bicubic,` +
        `crop=${Math.round(target.width / 2)}:${Math.round(target.height / 2)}[out]`,
    );
  }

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

/**
 * The caption fonts the editor loads (public/fonts/captions), for libass. The
 * app runs from the project folder; a standalone worker may not, so the
 * folder is looked for next to this file's project too.
 */
export function captionFontsDir(): string | null {
  const candidates = [path.join(process.cwd(), 'public', 'fonts', 'captions')];
  for (const dir of candidates) if (existsSync(path.join(dir, 'Inter-Regular.ttf'))) return dir;
  return null;
}



/**
 * The captions alone, over a transparent frame: a layer an editor puts above
 * the video (editor-package.ts). QuickTime Animation keeps the alpha and stays
 * small, because almost every pixel is empty; Premiere and Resolve both read it.
 */
export async function renderCaptionLayer(options: {
  cues: CaptionCue[];
  style: CaptionStyleConfig;
  aspectRatio: AspectRatio;
  durationSec: number;
  fps: number;
  outputPath: string;
  signal?: AbortSignal;
}): Promise<void> {
  const target = ASPECT_DIMENSIONS[options.aspectRatio] ?? ASPECT_DIMENSIONS['9:16'];
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-captions-'));
  try {
    const assPath = path.join(workDir, 'captions.ass');
    await writeFile(
      assPath,
      buildAssSubtitles(options.cues, options.style, { aspectRatio: options.aspectRatio, width: target.width, height: target.height }),
      'utf8',
    );
    const fonts = captionFontsDir();
    await runFfmpeg(
      [
        '-f', 'lavfi',
        '-i', `color=c=black@0.0:s=${target.width}x${target.height}:r=${options.fps}:d=${Math.max(0.1, options.durationSec).toFixed(3)},format=rgba`,
        '-vf', `ass='${escapeFilterPath(assPath)}'${fonts ? `:fontsdir='${escapeFilterPath(fonts)}'` : ''},format=argb`,
        '-c:v', 'qtrle',
        '-y', options.outputPath,
      ],
      { signal: options.signal },
    );
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
