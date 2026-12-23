/**
 * Frames of the clip as it would be exported now, without rendering it. Times
 * are seconds of the finished video; `clip` = 1 reads them as clip seconds,
 * the ones edits use.
 */
import { json, route } from '@/lib/api';
import { clipDesign } from '@/lib/design/title';
import type { EditorState } from '@/lib/editor-state';
import { fromJsonOr } from '@/lib/json';
import { clipRemovals, outputDuration, toOutputTime } from '@/lib/pauses';
import { clamp, round } from '@/lib/utils';
import { framesQuery, framesResponse, spread } from '@/services/frames';
import { requireOwnedClip } from '@/services/projects';
import { renderingService } from '@/services/rendering';
import type { AspectRatio } from '@/types';

export const runtime = 'nodejs';
export const maxDuration = 180;

export const GET = route<{ id: string }>(async ({ req, user, params }) => {
  const clip = await requireOwnedClip(params.id, user.id);
  const q = framesQuery(req);
  const state = fromJsonOr<EditorState>(clip.editorState, {});
  const { speed } = clipDesign(state, clip.aspectRatio as AspectRatio).design;
  const removed = state.pauses?.enabled ? clipRemovals(state.pauses.ranges, clip.start, clip.end) : [];
  const total = outputDuration(clip.end - clip.start, removed) / speed;
  const out = (t: number) => (req.nextUrl.searchParams.get('clip') === '1' ? toOutputTime(t, removed) / speed : t);
  const from = clamp(out(q.from ?? 0), 0, total);
  const to = q.to === undefined ? total : clamp(out(q.to), from, total);
  const times = (q.times?.map(out) ?? spread(from, to, q.count)).map((t) => round(clamp(t, 0, Math.max(0, total - 0.05)), 3));
  const frames = await renderingService.frames(clip.id, times, q.width, req.signal);
  return json({ duration_sec: round(total, 2), ...(await framesResponse(frames, q)) });
});
