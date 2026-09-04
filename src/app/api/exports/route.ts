import { z } from 'zod';
import { ExportStatus, JobStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { json, paginated, paginationSchema, parseBody, parseQuery, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { requireOwnedClip } from '@/services/projects';
import { usageService } from '@/services/usage';
import { getStorage } from '@/storage';

export const runtime = 'nodejs';

export const GET = route(async ({ req, user }) => {
  const { page, pageSize } = parseQuery(req, paginationSchema);

  const where = { userId: user.id };
  const [rows, total] = await Promise.all([
    prisma.export.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: { clip: { select: { id: true, title: true, thumbnailKey: true, projectId: true } } },
    }),
    prisma.export.count({ where }),
  ]);

  return json(
    paginated(rows.map((r) => ({ ...r, sizeBytes: Number(r.sizeBytes) })), total, page, pageSize),
  );
});

const createSchema = z.object({
  clipId: z.string().cuid(),
  format: z.enum(['mp4']).default('mp4'),
});

export const POST = route(async ({ req, user }) => {
  const { clipId, format } = await parseBody(req, createSchema);
  const clip = await requireOwnedClip(clipId, user.id);

  const render = await prisma.renderJob.findFirst({
    where: { clipId: clip.id, status: JobStatus.COMPLETED, outputKey: { not: null } },
    orderBy: { finishedAt: 'desc' },
  });

  if (!render?.outputKey) {
    throw errors.conflict('Render this clip before exporting it.');
  }

  // Exporting the same render twice should not create a second row; hand back
  // the existing export so repeated clicks are harmless.
  const existing = await prisma.export.findFirst({
    where: { clipId: clip.id, renderJobId: render.id, status: ExportStatus.READY },
  });

  const record =
    existing ??
    (await prisma.export.create({
      data: {
        userId: user.id,
        clipId: clip.id,
        renderJobId: render.id,
        status: ExportStatus.READY,
        format,
        aspectRatio: render.aspectRatio,
        storageKey: render.outputKey,
        sizeBytes: render.sizeBytes,
      },
    }));

  if (!existing) {
    await usageService.record(user.id, { clipsExported: 1 });
  }

  const url = (await getStorage().getSignedUrl(record.storageKey, 3600)).url;

  return json(
    { export: { ...record, sizeBytes: Number(record.sizeBytes) }, url },
    { status: existing ? 200 : 201 },
  );
});
