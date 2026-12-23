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
import { gameCrop, reactPanels, resolveLayout, splitPanels } from '@/lib/layout';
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
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ASPECT_DIMENSIONS, type AspectRatio, type CaptionCue, type CaptionStyleConfig, type RenderSpec } from '@/types';
import { buildAssSubtitles } from '@/lib/captions/ass';
import { clamp, round } from '@/lib/utils';
import { OVERLAY_FONT_BOX, overlayFontFile, overlayLineTop, overlayLines, overlayPadding } from '@/lib/overlay-text';
import { windowAt } from './reframe';
import { drawtextFeatures, probeMedia, runFfmpeg, type FfmpegProgress } from './ffmpeg';
import { duckExpression, musicGainExpression, musicSpeechRanges } from '@/lib/music';
import { buildScene, type Scene } from '@/lib/design/scene';
import { resolveDesign, type Design } from '@/lib/design/schema';
import { applyBroll, applyEffects, applyLayers, applyLook, applyProgress, type Compose } from './compose';
import { buildCropExpression, buildZoomExpression } from './render-expr';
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

export { buildCropExpression, buildZoomExpression };

export interface RenderOptions {
  /** Local path to the source video. */
  inputPath: string;
  outputPath: string;
  spec: RenderSpec;
  /** Local path to the watermark image, if any. */
  watermarkPath?: string | null;
  /** Local path to the music track of `spec.music`, if any. */
  musicPath?: string | null;
  /** Local paths of the design's library items, by id. A missing one costs its layer, never the render. */
  mediaPaths?: Record<string, string>;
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

/** Everything about the picture: filters that end in [vout], and the inputs they read. */
interface Picture {
  filters: string[];
  inputs: string[];
  design: Design;
  scene: Scene;
  removed: TimeRange[];
  fps: 30 | 60;
  duration: number;
  outDuration: number;
}

/**
 * The picture's filter graph. With `frameAt` (an output second) it is the
 * graph of that one frame: the source is opened there and its clock set to
 * it, so everything placed on the timeline is where it is in the export.
 */
async function buildPicture(options: Omit<RenderOptions, 'outputPath'>, workDir: string, frameAt: number | null): Promise<Picture> {
  const { inputPath, spec, watermarkPath } = options;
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
  const design = resolveDesign(spec.design);

  const inputs =
    frameAt === null
      ? ['-ss', String(spec.start), '-t', String(duration), '-i', inputPath]
      : ['-ss', String(round(spec.start + sourceAt(frameAt), 3)), '-t', '1', '-i', inputPath];
  const filters: string[] = [];
  let label = '0:v';
  if (frameAt !== null) {
    filters.push(`[0:v]setpts=PTS-STARTPTS,fps=${fps},setpts=N/${fps}/TB+${round(frameAt + 0.0004, 5)}/TB[seeked]`);
    label = 'seeked';
  }
  // Where timestamps rebuilt from the frame count start.
  const clock = frameAt === null ? '' : `+${round(frameAt + 0.0004, 5)}/TB`;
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
  const react = layout.kind === 'react' ? reactPanels(layout, spec.aspectRatio) : null;
  // The panel that follows the subject: the game, or whoever is talking.
  const panels =
    layout.kind === 'split'
      ? splitPanels(layout, spec.aspectRatio)
      : react
        ? { width: react.speaker.w, camHeight: react.broll.h, gameHeight: react.speaker.h }
        : null;
  const avoid = layout.kind === 'split' ? layout.cam : undefined;

  const scene = buildScene({ design, aspectRatio: spec.aspectRatio, layout, duration, removed, media: spec.media ?? {} });
  let counter = 0;
  const compose: Compose = {
    filters,
    inputs,
    fps,
    workDir,
    scene,
    mediaPaths: options.mediaPaths ?? {},
    frameAt,
    next: () => counter++,
  };

  // --- 0b. Pauses -------------------------------------------------------
  // Cut first, so every later filter sees output time. The rate is fixed
  // before `select` for the same reason as around zoompan: timestamps are
  // regenerated from the frame count, which only works at a known rate.
  if (removed.length && frameAt === null) {
    filters.push(`[${label}]fps=${fps},select='${keepExpression(duration, removed)}',setpts=N/${fps}/TB[trimmed]`);
    label = 'trimmed';
  }

  // --- 0c. Wide shots ---------------------------------------------------
  // Spans the plan shows whole: an untouched copy of the frame is kept
  // aside here and laid over the cropped canvas during those spans (step 3b).
  // Not in the react layout: its speaker panel is already most of the frame wide.
  const wide = (react ? [] : (plan?.wide ?? []))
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
  if (panels) {
    filters.push(`[${label}]split=2[gamesrc][camsrc]`);
    label = 'gamesrc';

    // Same centre path as the full-frame crop, in a squatter window.
    const sampleCount = plan?.keyframes.length ? clamp(Math.round(outDuration * 2), 2, 90) : 1;
    const xs: Array<{ t: number; v: number }> = [];
    let crop = gameCrop(srcW, srcH, panels, srcW / 2, avoid);
    for (let i = 0; i < sampleCount; i++) {
      const outT = sampleCount > 1 ? (outDuration * i) / (sampleCount - 1) : 0;
      const centre = plan?.keyframes.length
        ? (() => {
            const w = windowAt(plan, spec.start + sourceAt(outT));
            return w.x + w.w / 2;
          })()
        : srcW / 2;
      crop = gameCrop(srcW, srcH, panels, centre, avoid);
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
        `d=1:s=${frameWidth}x${frameHeight}:fps=${fps},setpts=N/FRAME_RATE/TB${clock}[zoomed]`,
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
  if (panels) {
    filters.push(
      `[${label}]scale=${panels.width}:${panels.gameHeight}:force_original_aspect_ratio=increase:flags=lanczos,` +
        `crop=${panels.width}:${panels.gameHeight},setsar=1,fps=${fps}[gamepanel]`,
    );
    let onTop = true;
    if (layout.kind === 'split') {
      const { cam } = layout;
      onTop = layout.camPosition === 'top';
      // The cam is cropped exactly and scaled to *cover* its panel: a webcam
      // is rarely the panel's shape, and bars around a face look unfinished.
      filters.push(
        `[camsrc]crop=${cam.w}:${cam.h}:${cam.x}:${cam.y},` +
          `scale=${panels.width}:${panels.camHeight}:force_original_aspect_ratio=increase:flags=lanczos,` +
          `crop=${panels.width}:${panels.camHeight},setsar=1,fps=${fps}[campanel]`,
      );
    } else if (layout.kind === 'react') {
      onTop = layout.position === 'bottom';
      // Under the footage, the talk blurred: what shows where no footage is
      // laid. Blurred small and blown up, which costs next to nothing.
      const small = `${even(panels.width / 10)}:${even(panels.camHeight / 10)}`;
      filters.push(
        `[camsrc]scale=${small}:force_original_aspect_ratio=increase:flags=bilinear,crop=${small},boxblur=6:2,` +
          `scale=${panels.width}:${panels.camHeight}:flags=bicubic,lutyuv=y=val*0.6,setsar=1,fps=${fps}[campanel]`,
      );
    }
    filters.push(onTop ? `[campanel][gamepanel]vstack=inputs=2[canvas]` : `[gamepanel][campanel]vstack=inputs=2[canvas]`);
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

  // --- 3c. Colour, footage, effects and the layers under the captions --
  // (src/video/compose.ts, from the scene the editor draws too)
  label = await applyLook(compose, label, design.look);
  label = await applyBroll(compose, label, design.brollLook);
  if (react) {
    // A thin line where the panels meet, or two bright pictures run together.
    const y = Math.min(react.speaker.y + react.speaker.h, react.broll.y + react.broll.h) - 3;
    filters.push(`[${label}]drawbox=x=0:y=${y}:w=iw:h=6:color=black@1:t=fill[seam]`);
    label = 'seam';
  }
  label = await applyEffects(compose, label);
  label = await applyLayers(compose, label, false);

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
  label = await applyLayers(compose, label, true);
  if (design.progress) label = await applyProgress(compose, label, design.progress);
  if (spec.watermark && watermarkPath) {
    const watermarkInput = inputs.filter((a) => a === '-i').length;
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
      `[${watermarkInput}:v]scale=${Math.round(target.width * scale)}:-1,format=rgba,colorchannelmixer=aa=${opacity.toFixed(3)}[wm]`,
    );
    filters.push(`[${label}][wm]overlay=${pos}:format=auto[watermarked]`);
    label = 'watermarked';
  }

  // The speed is the last thing: everything above is timed at normal speed.
  const speed = design.speed;
  const paced = Math.abs(speed - 1) > 0.001 && frameAt === null ? `setpts=PTS/${round(speed, 4)},fps=${fps},` : '';
  filters.push(`[${label}]${paced}format=yuv420p[vout]`);
  return { filters, inputs, design, scene, removed, fps, duration, outDuration };
}

/** ffmpeg's yuv420p needs even dimensions. */
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** `atempo` does 0.5x to 2x well; slower is done in two steps. */
function tempoFilters(factor: number): string[] {
  if (Math.abs(factor - 1) < 0.001) return [];
  const out: string[] = [];
  let left = factor;
  while (left < 0.5) {
    out.push('atempo=0.5');
    left /= 0.5;
  }
  out.push(`atempo=${round(left, 4)}`);
  return out;
}

export async function renderClip(options: RenderOptions): Promise<RenderResult> {
  const { inputPath, outputPath, spec, onProgress, signal, preset = 'veryfast', crf = 20 } = options;
  const target = ASPECT_DIMENSIONS[spec.aspectRatio] ?? ASPECT_DIMENSIONS['9:16'];
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-render-'));

  try {
    const { filters, inputs, design, scene, removed, duration, outDuration } = await buildPicture(options, workDir, null);
    const { speed } = design;
    // The finished length, and where a moment of the timeline lands in it.
    const finalDuration = round(outDuration / speed, 3);
    const paced = (t: number) => round(t / speed, 4);

    // --- 7. Audio ---------------------------------------------------------
    // A plain -af rather than part of the filter graph: with the stream mapped
    // as optional below, a source with no audio track still renders, where a
    // [0:a] label in the graph would fail the whole command.
    const audio = resolveAudioSettings(spec.audio);
    const measured =
      audio.normalize
        ? await measureLoudness({ inputPath, start: spec.start, duration, settings: audio, signal })
        : null;
    const chain = [
      buildAudioFilter(audio, outDuration, measured),
      // After the loudness is set, or setting it would undo these.
      ...(Math.abs(design.voice.volume - 1) > 0.001 ? [`volume=${round(design.voice.volume, 3)}`] : []),
      ...(scene.mutes.length ? [`volume=0:enable='${scene.mutes.map((m) => `between(t,${m.a},${m.b})`).join('+')}'`] : []),
      ...tempoFilters(speed),
    ]
      .filter(Boolean)
      .join(',') || null;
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
    const speech = musicSpeechRanges(spec.music?.speech ?? spec.speech ?? [], removed).map((r) => ({ start: paced(r.start), end: paced(r.end) }));
    if (spec.music && options.musicPath) {
      const musicInput = inputs.filter((a) => a === '-i').length;
      inputs.push('-stream_loop', '-1', '-ss', String(round(spec.music.offsetSec, 3)), '-i', options.musicPath);
      const gain = musicGainExpression(spec.music, speech, finalDuration);
      filters.push(
        `[${musicInput}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=duration=${finalDuration},asetpts=N/SR/TB,` +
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
        const ms = Math.round(paced(event.t) * 1000);
        filters.push(
          `[${input}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${event.gainDb}dB,adelay=${ms}|${ms}[sfx${i}]`,
        );
        beds.push(`[sfx${i}]`);
      });
    }
    // --- 7d. The design's sounds, and the sound of its footage -----------
    const bed = (args: string[], o: { at: number; length: number; volume: number; tempo?: number; fadeIn?: number; fadeOut?: number; duck?: boolean }) => {
      const input = inputs.filter((a) => a === '-i').length;
      inputs.push(...args);
      const ms = Math.round(o.at * 1000);
      const name = `bed${beds.length}`;
      filters.push(
        `[${input}:a:0]${[
          'aresample=48000',
          'aformat=channel_layouts=stereo',
          ...tempoFilters(o.tempo ?? 1),
          `atrim=duration=${round(o.length, 3)}`,
          'asetpts=N/SR/TB',
          `volume=${round(o.volume, 3)}`,
          ...(o.fadeIn ? [`afade=t=in:d=${round(Math.min(o.fadeIn, o.length), 3)}`] : []),
          // A few milliseconds at least: a sound cut mid-wave clicks.
          `afade=t=out:st=${round(Math.max(0, o.length - Math.max(0.012, o.fadeOut ?? 0)), 3)}:d=${round(Math.max(0.012, o.fadeOut ?? 0), 3)}`,
          `adelay=${ms}|${ms}`,
          ...(o.duck && speech.length ? [`volume=eval=frame:volume='${duckExpression(0.35, speech)}'`] : []),
        ].join(',')}[${name}]`,
      );
      beds.push(`[${name}]`);
    };
    for (const { a, b, sound } of scene.sounds) {
      const file = sound.sfx ? path.join(sfxDir, SFX_FILES[sound.sfx]) : options.mediaPaths?.[sound.mediaId!];
      if (!file || !existsSync(file)) continue;
      let length = (b - a) / speed;
      if (!sound.loop) {
        const natural = (await probeMedia(file, { signal }).catch(() => null))?.durationSec ?? 0;
        length = Math.min(length, natural - sound.from);
      }
      if (length < 0.03) continue;
      bed([...(sound.loop ? ['-stream_loop', '-1'] : []), '-ss', String(round(sound.from, 3)), '-i', file], {
        at: paced(a), length, volume: sound.volume, fadeIn: sound.fadeIn, fadeOut: sound.fadeOut, duck: sound.duck,
      });
    }
    const films = [
      ...scene.broll.map((p) => ({ a: p.a, b: p.b, media: p.media, ...{ id: p.item.mediaId, from: p.item.from, speed: p.item.speed, volume: p.item.volume } })),
      ...scene.layers.flatMap((p) =>
        p.layer.kind === 'video' ? [{ a: p.a, b: p.b, media: p.media!, id: p.layer.mediaId, from: p.layer.from, speed: p.layer.speed, volume: p.layer.volume }] : [],
      ),
    ];
    for (const f of films) {
      const file = options.mediaPaths?.[f.id];
      if (!file || f.volume <= 0.001 || f.media.kind !== 'video' || !f.media.hasAudio) continue;
      bed(['-ss', String(round(f.from, 3)), '-t', String(round((f.b - f.a) * f.speed + 0.1, 3)), '-i', file], {
        at: paced(f.a), length: (f.b - f.a) / speed, volume: f.volume, tempo: f.speed * speed,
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
      } else {
        // No voice to set the length: silence as long as the picture does, or
        // `-shortest` would end the clip with its last sound.
        filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${finalDuration}[voice]`);
        filters.push(`[voice]${beds.join('')}amix=inputs=${beds.length + 1}:duration=first:normalize=0,alimiter=limit=0.95:level=0[aout]`);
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
      runFfmpeg(argsFor(enc), { signal, totalDurationSec: finalDuration, onProgress, timeoutMs: 2 * 60 * 60 * 1000 });
    try {
      await run(encoder);
    } catch (err) {
      // A GPU that passed the probe can still fail on a real clip (driver,
      // memory, a busy card). The CPU always works: render again there.
      if (encoder === 'libx264' || err instanceof CommandCancelledError || signal?.aborted) throw err;
      markHardwareFailed();
      await run('libx264');
    }

    return { outputPath, durationSec: finalDuration, width: target.width, height: target.height };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Single frames of the clip exactly as the export draws them, without
 * encoding it: how someone who cannot scrub a preview (an AI) checks an edit.
 * `times` are seconds of the finished clip.
 */
export async function renderFrames(
  options: Omit<RenderOptions, 'outputPath' | 'onProgress'> & { times: number[]; width?: number },
): Promise<Array<{ timeSec: number; image: Buffer }>> {
  const { spec, signal, width = 540 } = options;
  const { speed } = resolveDesign(spec.design);
  const fps = spec.fps === 60 ? 60 : 30;
  const one = async (time: number) => {
    const workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-frame-'));
    try {
      const removed = spec.pauses?.enabled ? clipRemovals(spec.pauses.ranges ?? [], spec.start, spec.end) : [];
      const total = outputDuration(Math.max(0.2, spec.end - spec.start), removed);
      const at = Math.floor(clamp(time * speed, 0, Math.max(0, total - 2 / fps)) * fps + 1e-6) / fps;
      const { filters, inputs } = await buildPicture(options, workDir, at);
      const file = path.join(workDir, 'frame.jpg');
      await runFfmpeg(
        [...inputs, '-filter_complex', `${filters.join(';')};[vout]scale=${even(width)}:-2:flags=lanczos[small]`, '-map', '[small]', '-frames:v', '1', '-q:v', '3', file],
        { signal, timeoutMs: 120_000 },
      );
      return { timeSec: round(at / speed, 2), image: await readFile(file) };
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  };
  // A few at a time: each is a decode of up to a keyframe's worth of video.
  const out: Array<{ timeSec: number; image: Buffer }> = [];
  for (let i = 0; i < options.times.length; i += 3) out.push(...(await Promise.all(options.times.slice(i, i + 3).map(one))));
  return out;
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
