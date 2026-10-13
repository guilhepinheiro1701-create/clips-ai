import { VideoStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { json, route } from '@/lib/api';
import { AppError, errors } from '@/lib/errors';
import { createProcessingJob } from '@/services/jobs';
import { requireOwnedProject } from '@/services/projects';
import { usageService } from '@/services/usage';
import { getCapabilities } from '@/ai/registry';

export const runtime = 'nodejs';

export const POST = route<{ id: string }>(async ({ user, params }) => {
  const project = await requireOwnedProject(params.id, user.id);

  const video = await prisma.video.findUnique({ where: { projectId: project.id } });
  if (!video) {
    throw errors.validation('Upload a video before starting the analysis.');
  }
  if (video.status === VideoStatus.UPLOADING) {
    throw errors.conflict('The upload is still in progress.');
  }
  // A stream VOD has no file yet: the worker downloads its moments.
  const isVod = video.vod !== null;
  if (!video.storageKey && !isVod) {
    throw errors.validation('The uploaded file is missing. Upload it again.');
  }

  const capabilities = await getCapabilities();
  if (!capabilities.ffmpeg) {
    throw new AppError('ffmpeg_unavailable', 'ffmpeg is not installed on the server.', {
      action: 'Install ffmpeg, or set FFMPEG_PATH to its location, then try again.',
    });
  }

  await usageService.assertCanProcessVideo(user.id, user.plan);

  // Two clicks on "Start analysis" must not queue two pipelines. The unique
  // dedupe key makes the second call return the first job.
  const { job, created } = await createProcessingJob({ projectId: project.id, vod: isVod });

  if (created && capabilities.demoMode !== project.demoMode) {
    await prisma.project.update({
      where: { id: project.id },
      data: { demoMode: capabilities.demoMode },
    });
  }

  return json({ jobId: job.id, created, demoMode: capabilities.demoMode }, { status: created ? 202 : 200 });
}, { rateLimit: 'job' });
