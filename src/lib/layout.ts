/**
 * Clip layouts, shared by the editor preview and the renderer.
 *
 * Both sides compute the panel sizes and the game crop from the functions
 * here, so what the editor shows is what ffmpeg produces — the same rule the
 * reframe preview already follows.
 */
import { ASPECT_DIMENSIONS, type AspectRatio } from '@/types';
import { clamp } from '@/lib/utils';

export interface LayoutRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type ClipLayout =
  | { kind: 'full' }
  | {
      kind: 'split';
      /** The webcam overlay, in source pixels. */
      cam: LayoutRect;
      /** Share of the output height given to the cam panel. */
      camShare: number;
      camPosition: 'top' | 'bottom';
    };

export const FULL_LAYOUT: ClipLayout = { kind: 'full' };

/** A third-ish for the face, the rest for the game — the usual stream-clip split. */
export const DEFAULT_CAM_SHARE = 0.36;

/** Layouts other than full frame only exist for vertical output. */
export function layoutSupported(aspect: AspectRatio): boolean {
  return aspect === '9:16';
}

/**
 * Validate a stored layout against the clip it is about to be used for.
 *
 * Anything malformed, or a split for an aspect ratio that cannot hold one,
 * becomes full frame — a render must never fail on a stale layout.
 */
export function resolveLayout(
  raw: unknown,
  aspect: AspectRatio,
  sourceWidth: number,
  sourceHeight: number,
): ClipLayout {
  if (!raw || typeof raw !== 'object') return FULL_LAYOUT;
  const l = raw as Partial<Extract<ClipLayout, { kind: 'split' }>>;
  if (l.kind !== 'split' || !layoutSupported(aspect) || !l.cam) return FULL_LAYOUT;
  if (sourceWidth <= 0 || sourceHeight <= 0) return FULL_LAYOUT;

  const x = clamp(Math.round(Number(l.cam.x) || 0), 0, sourceWidth - 2);
  const y = clamp(Math.round(Number(l.cam.y) || 0), 0, sourceHeight - 2);
  const w = clamp(Math.round(Number(l.cam.w) || 0), 2, sourceWidth - x);
  const h = clamp(Math.round(Number(l.cam.h) || 0), 2, sourceHeight - y);
  if (w < 16 || h < 16) return FULL_LAYOUT;

  return {
    kind: 'split',
    cam: { x, y, w, h },
    camShare: clamp(Number(l.camShare) || DEFAULT_CAM_SHARE, 0.2, 0.55),
    camPosition: l.camPosition === 'bottom' ? 'bottom' : 'top',
  };
}

/** ffmpeg's yuv420p needs even dimensions. */
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export interface SplitPanels {
  width: number;
  camHeight: number;
  gameHeight: number;
}

export function splitPanels(layout: Extract<ClipLayout, { kind: 'split' }>, aspect: AspectRatio): SplitPanels {
  const target = ASPECT_DIMENSIONS[aspect];
  const camHeight = even(target.height * layout.camShare);
  return { width: target.width, camHeight, gameHeight: target.height - camHeight };
}

/**
 * The crop of the source that fills the game panel.
 *
 * Full source height, as wide as the panel's shape allows, centred where the
 * reframe plan was centred — so the game panel follows the same subject the
 * full-frame crop would have, just in a squatter window.
 */
export function gameCrop(
  sourceWidth: number,
  sourceHeight: number,
  panels: SplitPanels,
  centreX: number,
  avoid?: LayoutRect,
): LayoutRect {
  const aspect = panels.width / panels.gameHeight;
  const w = Math.min(sourceWidth, even(sourceHeight * aspect));
  const h = w < sourceWidth ? sourceHeight : Math.min(sourceHeight, even(sourceWidth / aspect));
  let x = clamp(Math.round(centreX - w / 2), 0, sourceWidth - w);
  const y = Math.round((sourceHeight - h) / 2);

  // Keep the webcam out of the game panel: it already has a panel of its own,
  // and a strip of it at the edge of the game reads as a mistake. The crop is
  // the full source height, so any horizontal overlap is a visible one. Slide
  // away from the cam when there is room on the other side; when there is not,
  // the crop stays put rather than squeezing the game.
  if (avoid && x < avoid.x + avoid.w && x + w > avoid.x) {
    const camOnRight = avoid.x + avoid.w / 2 > x + w / 2;
    if (camOnRight && avoid.x >= w) x = Math.min(x, avoid.x - w);
    else if (!camOnRight && sourceWidth - (avoid.x + avoid.w) >= w) x = Math.max(x, avoid.x + avoid.w);
  }
  return { x, y, w, h };
}
