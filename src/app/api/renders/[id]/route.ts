import { prisma } from '@/lib/db';
import { json, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { getStorage } from '@/storage';

export const runtime = 'nodejs';

export const GET = route<{ id: string }>(async ({ user, params }) => {
  const render = await prisma.renderJob.findFirst({
    where: { id: params.id, clip: { project: { userId: user.id } } },
    select: {
      id: true,
      clipId: true,
      status: true,
      progress: true,
      aspectRatio: true,
      outputKey: true,
      posterKey: true,
      sizeBytes: true,
      durationSec: true,
      errorMessage: true,
      attempts: true,
      maxAttempts: true,
      startedAt: true,
      finishedAt: true,
      createdAt: true,
    },
  });
  if (!render) throw errors.notFound('Render');

  // Signed URLs are minted on read, never stored — they expire.
  const url = render.outputKey
    ? (await getStorage().getSignedUrl(render.outputKey, 3600)).url
    : null;

  return json({ render: { ...render, sizeBytes: Number(render.sizeBytes), url } });
});
