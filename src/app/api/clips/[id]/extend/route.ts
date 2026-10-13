/**
 * Extend a stream clip past the part of the broadcast downloaded around it.
 *
 * The editor trims freely inside that part; this is for the rest. The work
 * — fetching that part of the stream, transcribing it, moving the clip — is
 * a job, and the response is its id for the editor to follow.
 */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { requireOwnedClip } from '@/services/projects';
import { createVodEditJob } from '@/services/jobs';
import { requireEditableStream } from '@/vod/edit-guard';

export const runtime = 'nodejs';

const schema = z
  .object({
    /** Seconds to start earlier (negative: later). */
    before: z.number().min(-3600).max(3600).default(0),
    /** Seconds to end later (negative: earlier). */
    after: z.number().min(-3600).max(3600).default(0),
  })
  .refine((v) => v.before !== 0 || v.after !== 0, 'Say how much to extend the clip by.');

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const clip = await requireOwnedClip(params.id, user.id);
  const body = await parseBody(req, schema);
  await requireEditableStream(clip.projectId);
  const { job, created } = await createVodEditJob(clip.projectId, { kind: 'extend', clipId: clip.id, ...body });
  return json({ jobId: job.id, created }, { status: created ? 202 : 200 });
}, { rateLimit: 'job' });
