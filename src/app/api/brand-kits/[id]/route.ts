import { prisma } from '@/lib/db';
import { json, parseBody, route } from '@/lib/api';
import { brandKitSchema } from '@/lib/validation';
import { errors } from '@/lib/errors';
import { getStorage } from '@/storage';

export const runtime = 'nodejs';

async function requireKit(id: string, userId: string) {
  const kit = await prisma.brandKit.findFirst({ where: { id, userId } });
  if (!kit) throw errors.notFound('Brand kit');
  return kit;
}

export const PATCH = route<{ id: string }>(async ({ req, user, params }) => {
  const before = await requireKit(params.id, user.id);
  const body = await parseBody(req, brandKitSchema.partial());

  // One kit is always the default: it stops being so when another takes over, not on its own.
  if (before.isDefault && body.isDefault === false) delete body.isDefault;
  if (body.captionStyleId && !(await prisma.captionStyle.findFirst({ where: { id: body.captionStyleId, OR: [{ userId: user.id }, { isSystem: true }] }, select: { id: true } })))
    throw errors.notFound('Caption style');

  const kit = await prisma.$transaction(async (tx) => {
    if (body.isDefault) {
      await tx.brandKit.updateMany({ where: { userId: user.id }, data: { isDefault: false } });
    }
    return tx.brandKit.update({ where: { id: params.id }, data: body });
  });

  return json({ brandKit: kit });
});

export const DELETE = route<{ id: string }>(async ({ user, params }) => {
  const kit = await requireKit(params.id, user.id);

  const remaining = await prisma.brandKit.count({ where: { userId: user.id } });
  if (remaining <= 1) {
    throw errors.conflict('You need at least one brand kit. Edit this one instead of deleting it.');
  }

  if (kit.logoKey) await getStorage().delete(kit.logoKey).catch(() => {});
  await prisma.brandKit.delete({ where: { id: params.id } });

  // Promote another kit so a default always exists.
  if (kit.isDefault) {
    const next = await prisma.brandKit.findFirst({ where: { userId: user.id }, orderBy: { createdAt: 'asc' } });
    if (next) await prisma.brandKit.update({ where: { id: next.id }, data: { isDefault: true } });
  }

  return json({ ok: true });
});
