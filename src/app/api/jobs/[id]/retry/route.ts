import { prisma } from '@/lib/db';
import { json, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { retryJob } from '@/services/jobs';

export const runtime = 'nodejs';

export const POST = route<{ id: string }>(async ({ user, params }) => {
  const job = await prisma.job.findFirst({
    where: { id: params.id, project: { userId: user.id } },
    select: { id: true },
  });
  if (!job) throw errors.notFound('Job');

  await retryJob(params.id);
  return json({ ok: true });
}, { rateLimit: 'job' });
