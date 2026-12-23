/** Frames of a library video, on one sheet with their times, or apart. */
import { json, route } from '@/lib/api';
import { framesQuery, framesResponse, spread } from '@/services/frames';
import { mediaFrames, requireMedia } from '@/services/media';

export const runtime = 'nodejs';
export const maxDuration = 120;

export const GET = route<{ id: string }>(async ({ req, user, params }) => {
  const row = await requireMedia(user.id, params.id);
  const q = framesQuery(req);
  const from = q.from ?? 0;
  const to = Math.min(q.to ?? row.durationSec, row.durationSec);
  const times = q.times ?? spread(from, to, q.count);
  return json(await framesResponse(await mediaFrames(row, times, q.width), q));
});
