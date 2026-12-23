/**
 * The clip as a timeline (GET), edited by named operations (POST) or put back
 * as it was before the last edit (DELETE). See src/lib/design/ops.ts.
 */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { clipTimeline, editClip, undoEdit } from '@/services/clip-edit';

export const runtime = 'nodejs';
export const maxDuration = 120;

const schema = z.object({ operations: z.array(z.object({ op: z.string().max(40) }).passthrough()).min(1).max(100) });

export const GET = route<{ id: string }>(async ({ user, params }) => json(await clipTimeline(user.id, params.id)));

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const { operations } = await parseBody(req, schema);
  return json(await editClip(user.id, params.id, operations));
});

export const DELETE = route<{ id: string }>(async ({ user, params }) => json(await undoEdit(user.id, params.id)));
