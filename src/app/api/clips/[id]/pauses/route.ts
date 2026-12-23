/**
 * Find the pauses in a clip — and, when asked, the hesitations ("um", "éé")
 * and stutters, which are cut the same way (speech cleanup).
 *
 * Returns the ranges rather than saving them: the editor puts them into its
 * own state, where they are undoable and saved with everything else. The trim
 * comes from the request because the editor's current trim may not be saved
 * yet, and pauses outside it are of no use.
 */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { requireOwnedClip } from '@/services/projects';
import { findClipPauses } from '@/services/clip-pauses';

export const runtime = 'nodejs';
export const maxDuration = 120;

const schema = z.object({
  minPauseSec: z.number().min(0.25).max(3),
  fillers: z.boolean().optional(),
  repeats: z.boolean().optional(),
  start: z.number().min(0).optional(),
  end: z.number().min(0).optional(),
});

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const clip = await requireOwnedClip(params.id, user.id);
  return json(await findClipPauses(clip, await parseBody(req, schema), req.signal));
});
