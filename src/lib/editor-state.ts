/**
 * The clip's editor state, and the one place that decides how it is updated.
 *
 * Several writers share this JSON column: the editor (zoom, overlays, audio)
 * and the pipeline (the auto-zoom plan). A PATCH used to replace the whole
 * object with what the editor sent — and the editor never sends `autoZoom`,
 * because it does not own it — so saving any edit silently deleted the zoom
 * plan. Updates are merged here instead, field by field.
 */
import type { TextOverlay } from '@/types';
import type { AudioSettings } from '@/lib/audio-settings';
import { rebaseZoomPlan, type ZoomCurveKeyframe as ZoomKeyframe } from '@/lib/zoom-curve';
import type { ClipLayout, LayoutRect } from '@/lib/layout';
import type { PauseSettings } from '@/lib/pauses';
import { resolveDesign, shiftDesign, type Design } from '@/lib/design/schema';

export interface EditorState {
  zoom?: number;
  overlays?: TextOverlay[];
  autoZoom?: { keyframes: ZoomKeyframe[]; punches?: number[]; /** Placed by hand: kept when the automatic zoom is off in Settings. */ manual?: boolean } | null;
  audio?: Partial<AudioSettings> | null;
  layout?: ClipLayout | null;
  /** The webcam overlay the pipeline found, kept so the split can be switched back on. */
  facecam?: LayoutRect | null;
  pauses?: PauseSettings | null;
  /** Layers, b-roll, colour, effects, sounds and speed (src/lib/design). */
  design?: Design | null;
  /** This clip renders without captions (overrides the project's choice). */
  captionsOff?: boolean;
  /** This clip renders without its auto zoom; the plan is kept, to switch back on. */
  autoZoomOff?: boolean;
  /** This clip renders without sound effects (the whoosh on each punch, the pop on highlighted words). */
  sfxOff?: boolean;
  /**
   * The last Premiere round trip: where the package's source file starts in
   * the clip's source (to read an edited XML back), and when it came back.
   */
  premiere?: { offset: number; exportedAt: string; importedAt?: string; pieces?: number } | null;
}

/** Whether a clip shows captions: its own switch first, then the project's. */
export function captionsShown(state: EditorState, projectOptions?: { captions?: boolean } | null): boolean {
  if (state.captionsOff !== undefined) return !state.captionsOff;
  return projectOptions?.captions !== false;
}

export type EditorStatePatch = Pick<EditorState, 'zoom' | 'overlays' | 'audio' | 'layout' | 'pauses' | 'captionsOff' | 'autoZoomOff' | 'sfxOff' | 'design'> & {
  /** The editor may clear the auto-zoom, never write one. */
  autoZoom?: null;
};

export function mergeEditorState(
  existing: EditorState,
  patch: EditorStatePatch | undefined,
  timing?: { oldStart: number; newStart: number; newEnd: number },
): EditorState {
  const next: EditorState = { ...existing };

  if (patch) {
    if (patch.zoom !== undefined) next.zoom = patch.zoom;
    if (patch.overlays !== undefined) next.overlays = patch.overlays;
    if (patch.audio !== undefined) {
      next.audio = patch.audio === null ? null : { ...(existing.audio ?? {}), ...patch.audio };
    }
    if (patch.layout !== undefined) next.layout = patch.layout;
    if (patch.pauses !== undefined) next.pauses = patch.pauses;
    if (patch.captionsOff !== undefined) next.captionsOff = patch.captionsOff;
    if (patch.autoZoomOff !== undefined) next.autoZoomOff = patch.autoZoomOff;
    if (patch.sfxOff !== undefined) next.sfxOff = patch.sfxOff;
    if (patch.design !== undefined) next.design = patch.design;
    if (patch.autoZoom === null) next.autoZoom = null;
  }

  // A trim moves the clip under the plan; move the plan with it.
  if (timing && next.autoZoom?.keyframes?.length) {
    const shift = timing.newStart - timing.oldStart;
    const duration = timing.newEnd - timing.newStart;
    if (Math.abs(shift) > 0.0005 || next.autoZoom.keyframes.some((k) => k.t > duration)) {
      next.autoZoom = rebaseZoomPlan(next.autoZoom, shift, duration);
    }
  }

  // So do the layers and the rest of the design.
  // One sent along with the trim was laid out over the new edges already.
  if (timing && patch?.design === undefined && next.design && Math.abs(timing.newStart - timing.oldStart) > 0.0005) {
    next.design = shiftDesign(resolveDesign(next.design), timing.newStart - timing.oldStart, timing.newEnd - timing.newStart);
  }

  return next;
}
