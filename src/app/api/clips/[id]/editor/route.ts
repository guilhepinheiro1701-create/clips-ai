/**
 * The phone's clip editor. GET opens the clip as a draft with everything the
 * editor offers; POST runs an operation on a draft that is not saved and
 * answers with the draft and what to draw (services/clip-draft). Saving is
 * PATCH /api/clips/[id] with the draft as its body.
 */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { requireOwnedClip } from '@/services/projects';
import { applyOperation, draftScene, draftSchema, openDraft, operationSchema, spokenCues } from '@/services/clip-draft';
import type { CaptionStyleConfig } from '@/types';

export const runtime = 'nodejs';
export const maxDuration = 300;

export const GET = route<{ id: string }>(async ({ user, params }) => json(await openDraft(await requireOwnedClip(params.id, user.id))));

const schema = z.object({
  draft: draftSchema,
  op: operationSchema.nullish(),
  /** Layer pictures the phone already holds, by key. */
  have: z.array(z.string().max(40)).max(400).default([]),
});

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const clip = await requireOwnedClip(params.id, user.id);
  const { draft, op, have } = await parseBody(req, schema);
  const next = op ? await applyOperation(clip, draft, op, req.signal) : draft;
  return json({ draft: next, scene: await draftScene(clip, next, have) });
});

const spoken = z.object({
  start: z.number().min(0),
  end: z.number().min(0),
  gaps: z.array(z.object({ start: z.number().min(0), end: z.number().min(0) })).max(4),
  style: z.record(z.unknown()).nullish(),
});

/** The cues of seconds a trim brought back, for the site's editor. */
export const PUT = route<{ id: string }>(async ({ req, user, params }) => {
  const clip = await requireOwnedClip(params.id, user.id);
  const { start, end, gaps, style } = await parseBody(req, spoken);
  return json({ cues: await spokenCues(clip.id, start, end, gaps, (style ?? null) as Partial<CaptionStyleConfig> | null) });
});
