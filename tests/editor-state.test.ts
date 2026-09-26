/**
 * Editor state updates.
 *
 * The first test is the bug this module exists for: saving anything in the
 * editor used to delete the auto-zoom plan, because the PATCH replaced the
 * whole object with the fields the editor happens to send.
 */
import { describe, expect, it } from 'vitest';
import { mergeEditorState, type EditorState } from '@/lib/editor-state';
import { rebaseZoomPlan, zoomAt } from '@/ai/zoom';

const plan = {
  // One punch: in at 4s, held, out by 6s, in a 20s clip.
  keyframes: [
    { t: 0, z: 1 }, { t: 4, z: 1 }, { t: 4.4, z: 1.3 }, { t: 5.4, z: 1.3 }, { t: 6, z: 1 }, { t: 20, z: 1 },
  ],
  punches: [4],
};

const saved: EditorState = { zoom: 1, overlays: [], autoZoom: plan };

describe('mergeEditorState', () => {
  it('keeps the auto-zoom plan when the editor saves', () => {
    // Exactly what the editor sends: it does not own `autoZoom`.
    const next = mergeEditorState(saved, { zoom: 1.2, overlays: [] });
    expect(next.autoZoom).toEqual(plan);
    expect(next.zoom).toBe(1.2);
  });

  it('lets the editor switch the auto-zoom off', () => {
    expect(mergeEditorState(saved, { autoZoom: null }).autoZoom).toBeNull();
  });

  it('merges audio settings field by field', () => {
    const withAudio = mergeEditorState(saved, { audio: { normalize: false, denoise: 'light' } });
    const next = mergeEditorState(withAudio, { audio: { enhanceVoice: true } });
    expect(next.audio).toEqual({ normalize: false, denoise: 'light', enhanceVoice: true });
  });

  it('moves the zoom plan with a trim', () => {
    // Start moved 3s later: the punch that was at 4s is now at 1s.
    const next = mergeEditorState(saved, undefined, { oldStart: 10, newStart: 13, newEnd: 30 });
    expect(next.autoZoom?.punches).toEqual([1]);
    expect(zoomAt({ keyframes: next.autoZoom!.keyframes, punches: [], coverage: 0 }, 1.9)).toBeCloseTo(
      zoomAt({ keyframes: plan.keyframes, punches: [], coverage: 0 }, 4.9),
      3,
    );
  });

  it('leaves the plan untouched when the trim does not move anything it depends on', () => {
    const next = mergeEditorState(saved, undefined, { oldStart: 10, newStart: 10, newEnd: 35 });
    expect(next.autoZoom).toEqual(plan);
  });
});

describe('rebaseZoomPlan', () => {
  it('pins the edge to the zoom at that instant when a trim cuts a punch in half', () => {
    // New start lands mid-hold, at 5s of the old clip.
    const next = rebaseZoomPlan(plan, 5, 15)!;
    expect(next.keyframes[0]).toEqual({ t: 0, z: 1.3 });
    expect(next.punches).toEqual([]); // the punch began before the new start
  });

  it('drops a plan the trim cut every punch out of', () => {
    expect(rebaseZoomPlan(plan, 8, 10)).toBeNull();
  });

  it('never leaves a keyframe past the new end', () => {
    const next = rebaseZoomPlan(plan, 0, 5)!;
    expect(Math.max(...next.keyframes.map((k) => k.t))).toBe(5);
  });
});
