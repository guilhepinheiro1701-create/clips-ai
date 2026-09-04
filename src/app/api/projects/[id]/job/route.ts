import { prisma } from '@/lib/db';
import { json, route } from '@/lib/api';
import { requireOwnedProject } from '@/services/projects';
import { jobSelect, toJobDto } from '@/services/job-dto';

export const runtime = 'nodejs';

export const GET = route<{ id: string }>(async ({ user, params }) => {
  await requireOwnedProject(params.id, user.id);

  const job = await prisma.job.findFirst({
    where: { projectId: params.id },
    orderBy: { createdAt: 'desc' },
    select: jobSelect,
  });

  return json({ job: job ? toJobDto(job) : null });
});
