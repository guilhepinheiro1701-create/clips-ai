import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { captionCueSchema } from '@/lib/validation';
import { captionService } from '@/services/caption';
import { requireOwnedClip } from '@/services/projects';
import { buildSrt, buildVtt } from '@/lib/captions/ass';
import type { CaptionCue } from '@/types';

export const runtime = 'nodejs';

export const GET = route<{ id: string }>(async ({ user, params }) => {
  await requireOwnedClip(params.id, user.id);
  const [cues, style] = await Promise.all([
    captionService.resolveCues(params.id),
    captionService.resolveStyle(params.id),
  ]);
  return json({
    cues,
    style,
    srt: buildSrt(cues, style),
    vtt: buildVtt(cues),
  });
});

const saveSchema = z.object({
  cues: z.array(captionCueSchema).max(2000),
});

export const PUT = route<{ id: string }>(async ({ req, user, params }) => {
  await requireOwnedClip(params.id, user.id);
  const { cues } = await parseBody(req, saveSchema);
  const saved = await captionService.saveCues(params.id, cues as CaptionCue[]);
  return json({ cues: saved });
});

/** Discard manual edits and re-derive cues from the transcript. */
export const DELETE = route<{ id: string }>(async ({ user, params }) => {
  await requireOwnedClip(params.id, user.id);
  await captionService.resetCues(params.id);
  const cues = await captionService.resolveCues(params.id);
  return json({ cues });
});
