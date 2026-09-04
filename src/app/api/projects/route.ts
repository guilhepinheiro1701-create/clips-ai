import { z } from 'zod';
import { ProjectStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { json, paginated, paginationSchema, parseBody, parseQuery, route } from '@/lib/api';
import { createProjectSchema } from '@/lib/validation';
import { DEFAULT_PROCESSING_OPTIONS, DURATION_PRESETS, type ProcessingOptions } from '@/types';
import { normalizeWeights } from '@/ai/scoring';
import { toJson } from '@/lib/json';
import { projectCardSelect, toProjectCard } from '@/services/projects';

export const runtime = 'nodejs';

const listQuery = paginationSchema.extend({
  status: z.enum(['ALL', 'DRAFT', 'PROCESSING', 'READY', 'FAILED']).default('ALL'),
  q: z.string().trim().max(120).optional(),
});

export const GET = route(async ({ req, user }) => {
  const { page, pageSize, status, q } = parseQuery(req, listQuery);

  const where = {
    userId: user.id,
    ...(status !== 'ALL' ? { status: status as ProjectStatus } : {}),
    ...(q ? { name: { contains: q, mode: 'insensitive' as const } } : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.project.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: projectCardSelect,
    }),
    prisma.project.count({ where }),
  ]);

  return json(paginated(rows.map(toProjectCard), total, page, pageSize));
});

export const POST = route(async ({ req, user }) => {
  const body = await parseBody(req, createProjectSchema);
  const duration = DURATION_PRESETS[body.options.durationPreset];

  const options: ProcessingOptions = {
    ...DEFAULT_PROCESSING_OPTIONS,
    ...body.options,
    minDurationSec: duration.min,
    maxDurationSec: duration.max,
    weights: normalizeWeights(body.options.weights),
  } as ProcessingOptions;

  // Verify the brand kit belongs to this user before linking it.
  let brandKitId = body.brandKitId ?? null;
  if (brandKitId) {
    const kit = await prisma.brandKit.findFirst({
      where: { id: brandKitId, userId: user.id },
      select: { id: true },
    });
    brandKitId = kit?.id ?? null;
  }
  if (!brandKitId && options.applyBrandKit) {
    const fallback = await prisma.brandKit.findFirst({
      where: { userId: user.id, isDefault: true },
      select: { id: true },
    });
    brandKitId = fallback?.id ?? null;
  }

  const project = await prisma.project.create({
    data: {
      userId: user.id,
      name: body.name,
      description: body.description,
      status: ProjectStatus.DRAFT,
      options: toJson(options),
      brandKitId,
    },
    select: projectCardSelect,
  });

  return json({ project: toProjectCard(project) }, { status: 201 });
}, { rateLimit: 'api' });
