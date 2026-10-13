/**
 * Make a clip at any point of a stream: a moment the algorithm found but did
 * not pick, or a second the user chose on the timeline. Queued as a job; the
 * response is its id.
 */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { requireOwnedProject } from '@/services/projects';
import { createVodEditJob } from '@/services/jobs';
import { requireEditableStream } from '@/vod/edit-guard';

export const runtime = 'nodejs';

const schema = z.object({
  vodTime: z.number().min(0).max(24 * 3600),
  momentId: z.string().trim().max(40).optional().nullable(),
});

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const project = await requireOwnedProject(params.id, user.id);
  const body = await parseBody(req, schema);
  const state = await requireEditableStream(project.id);
  if (body.vodTime > state.info.durationSec) throw errors.validation('That time is past the end of the stream.');
  if (body.momentId && !state.moments.some((m) => m.id === body.momentId)) throw errors.validation('That moment does not exist.');
  const { job, created } = await createVodEditJob(project.id, {
    kind: 'clipAt',
    vodTime: body.vodTime,
    momentId: body.momentId ?? null,
  });
  return json({ jobId: job.id, created }, { status: created ? 202 : 200 });
}, { rateLimit: 'job' });
