import { prisma } from '@/lib/db';
import { json, parseBody, route } from '@/lib/api';
import { brandKitSchema } from '@/lib/validation';
import { errors } from '@/lib/errors';

export const runtime = 'nodejs';

export const GET = route(async ({ user }) => {
  const kits = await prisma.brandKit.findMany({
    where: { userId: user.id },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    include: { captionStyle: { select: { id: true, name: true, presetKey: true } } },
  });
  return json({ brandKits: kits });
});

export const POST = route(async ({ req, user }) => {
  const body = await parseBody(req, brandKitSchema);

  if (body.captionStyleId) {
    const style = await prisma.captionStyle.findFirst({
      where: { id: body.captionStyleId, OR: [{ userId: user.id }, { isSystem: true }] },
      select: { id: true },
    });
    if (!style) throw errors.notFound('Caption style');
  }

  // Exactly one default: promoting a new one demotes the rest.
  const kit = await prisma.$transaction(async (tx) => {
    if (body.isDefault) {
      await tx.brandKit.updateMany({ where: { userId: user.id }, data: { isDefault: false } });
    }
    const count = await tx.brandKit.count({ where: { userId: user.id } });
    return tx.brandKit.create({
      data: {
        userId: user.id,
        name: body.name,
        isDefault: body.isDefault ?? count === 0,
        primaryColor: body.primaryColor,
        secondaryColor: body.secondaryColor,
        textColor: body.textColor,
        fontFamily: body.fontFamily,
        watermarkEnabled: body.watermarkEnabled,
        watermarkPosition: body.watermarkPosition,
        watermarkOpacity: body.watermarkOpacity,
        watermarkScale: body.watermarkScale,
        captionStyleId: body.captionStyleId ?? null,
      },
    });
  });

  return json({ brandKit: kit }, { status: 201 });
});
