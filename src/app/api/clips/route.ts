import { z } from 'zod';
import { prisma } from '@/lib/db';
import { json, paginated, paginationSchema, parseQuery, route } from '@/lib/api';
import { clipSelect, toClipDto } from '@/services/clips';

export const runtime = 'nodejs';

const query = paginationSchema.extend({
  projectId: z.string().cuid().optional(),
  status: z.enum(['ALL', 'DRAFT', 'READY', 'RENDERING', 'RENDERED', 'FAILED']).default('ALL'),
  sort: z.enum(['score', 'recent', 'duration', 'favorited']).default('score'),
  /** Only the clips marked favorite (the Favoritos page). */
  favorites: z.enum(['true', 'false']).optional(),
});

export const GET = route(async ({ req, user }) => {
  const { page, pageSize, projectId, status, sort, favorites } = parseQuery(req, query);

  const where = {
    project: { userId: user.id },
    ...(projectId ? { projectId } : {}),
    ...(status !== 'ALL' ? { status: status as never } : {}),
    ...(favorites === 'true' ? { favoritedAt: { not: null } } : {}),
  };

  const orderBy =
    sort === 'favorited'
      ? { favoritedAt: 'desc' as const }
      : sort === 'recent'
      ? { createdAt: 'desc' as const }
      : sort === 'duration'
        ? { end: 'desc' as const }
        : { score: { total: 'desc' as const } };

  const [rows, total] = await Promise.all([
    prisma.clip.findMany({
      where,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: { ...clipSelect, project: { select: { id: true, name: true } } },
    }),
    prisma.clip.count({ where }),
  ]);

  return json(
    paginated(
      rows.map((row) => ({ ...toClipDto(row), project: row.project })),
      total,
      page,
      pageSize,
    ),
  );
});
