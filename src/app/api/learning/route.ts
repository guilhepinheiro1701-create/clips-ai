/** Learning presets (services/learning.ts): list and create. */
import { z } from 'zod';
import { presetParamsSchema } from '@/lib/preset-params';
import { toJson } from '@/lib/json';
import { prisma } from '@/lib/db';
import { json, parseBody, route } from '@/lib/api';
import { neuronsOf } from '@/services/learning';

export const runtime = 'nodejs';

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  kind: z.enum(['shorts', 'long', 'any']).default('any'),
  params: presetParamsSchema.optional(),
});

export const GET = route(async ({ user }) => {
  const profiles = await prisma.learningProfile.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: 'desc' },
    include: { examples: { select: { label: true, status: true, factors: true } } },
  });
  return json({
    profiles: profiles.map((p) => ({
      id: p.id,
      name: p.name,
      kind: p.kind,
      summary: p.summary,
      updatedAt: p.updatedAt,
      counts: {
        want: p.examples.filter((e) => e.label === 'want').length,
        avoid: p.examples.filter((e) => e.label === 'avoid').length,
        pending: p.examples.filter((e) => e.status === 'pending' || e.status === 'analyzing').length,
      },
      neurons: neuronsOf(p).values,
    })),
  });
});

export const POST = route(async ({ req, user }) => {
  const body = await parseBody(req, createSchema);
  const { params, ...rest } = body;
  const profile = await prisma.learningProfile.create({ data: { userId: user.id, ...rest, ...(params ? { params: toJson(params) } : {}) } });
  return json({ profile }, { status: 201 });
});
