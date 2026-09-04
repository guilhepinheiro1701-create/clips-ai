import { prisma } from '@/lib/db';
import { json, parseBody, route } from '@/lib/api';
import { captionStyleSchema } from '@/lib/validation';
import { errors } from '@/lib/errors';
import { toJson } from '@/lib/json';

export const runtime = 'nodejs';

export const PATCH = route<{ id: string }>(async ({ req, user, params }) => {
  const existing = await prisma.captionStyle.findFirst({
    where: { id: params.id, userId: user.id },
  });
  // System presets are shared by everyone — editing one would change it for all.
  if (!existing) throw errors.notFound('Caption style');

  const body = await parseBody(req, captionStyleSchema.partial());
  const style = await prisma.captionStyle.update({
    where: { id: params.id },
    data: {
      name: body.name,
      ...(body.config ? { config: toJson(body.config) } : {}),
    },
  });

  return json({ style });
});

export const DELETE = route<{ id: string }>(async ({ user, params }) => {
  const existing = await prisma.captionStyle.findFirst({
    where: { id: params.id, userId: user.id },
  });
  if (!existing) throw errors.notFound('Caption style');

  await prisma.captionStyle.delete({ where: { id: params.id } });
  return json({ ok: true });
});
