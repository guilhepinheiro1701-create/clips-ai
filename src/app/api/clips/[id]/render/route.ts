import { JobStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { json, parseBody, route } from '@/lib/api';
import { AppError, errors } from '@/lib/errors';
import { renderSchema } from '@/lib/validation';
import { renderingService } from '@/services/rendering';
import { markEdited, requireOwnedClip } from '@/services/projects';
import { getCapabilities } from '@/ai/registry';
import { feedbackService } from '@/services/feedback';
import type { AspectRatio } from '@/types';

export const runtime = 'nodejs';

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const clip = await requireOwnedClip(params.id, user.id);
  const { aspectRatio } = await parseBody(req, renderSchema);

  const capabilities = await getCapabilities();
  if (!capabilities.ffmpeg) {
    throw new AppError('ffmpeg_unavailable', 'ffmpeg is not installed, so clips cannot be rendered.', {
      action: 'Install ffmpeg, or set FFMPEG_PATH, then try again.',
    });
  }

  if (!clip.project.video?.storageKey) {
    throw errors.validation('The source video for this clip is no longer available.');
  }

  const { jobId, created } = await renderingService.enqueue(
    clip.id,
    (aspectRatio as AspectRatio | undefined) ?? undefined,
  );
  // A clip someone renders is one they want: a re-run of the analysis keeps it.
  await markEdited(clip.id);
  await feedbackService.kept(clip);

  return json({ renderJobId: jobId, created }, { status: created ? 202 : 200 });
}, { rateLimit: 'render' });

export const DELETE = route<{ id: string }>(async ({ user, params }) => {
  const clip = await requireOwnedClip(params.id, user.id);

  const active = await prisma.renderJob.findFirst({
    where: { clipId: clip.id, status: { in: [JobStatus.PENDING, JobStatus.RUNNING] } },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  });
  if (!active) throw errors.conflict('There is no render in progress for this clip.');

  await renderingService.requestCancel(active.id);
  return json({ ok: true });
});
