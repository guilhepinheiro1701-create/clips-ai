import { prisma } from '@/lib/db';
import { json, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { jobSelect, toJobDto } from '@/services/job-dto';

export const runtime = 'nodejs';

export const GET = route<{ id: string }>(async ({ user, params }) => {
  const job = await prisma.job.findFirst({
    where: { id: params.id, project: { userId: user.id } },
    select: jobSelect,
  });
  if (!job) throw errors.notFound('Job');
  return json({ job: toJobDto(job) });
});
