import { prisma } from '@/lib/db';
import { json, parseBody, route } from '@/lib/api';
import { settingsSchema } from '@/lib/validation';

export const runtime = 'nodejs';

export const GET = route(async ({ user }) => {
  const [settings, account] = await Promise.all([
    prisma.userSettings.upsert({
      where: { userId: user.id },
      create: { userId: user.id },
      update: {},
    }),
    prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { id: true, name: true, email: true, plan: true, avatarColor: true, createdAt: true },
    }),
  ]);
  return json({ settings, account });
});

export const PATCH = route(async ({ req, user }) => {
  const body = await parseBody(req, settingsSchema);
  const { name, ...settingsFields } = body;

  const [settings, account] = await Promise.all([
    prisma.userSettings.upsert({
      where: { userId: user.id },
      create: { userId: user.id, ...settingsFields },
      update: settingsFields,
    }),
    name
      ? prisma.user.update({
          where: { id: user.id },
          data: { name },
          select: { id: true, name: true, email: true, plan: true, avatarColor: true, createdAt: true },
        })
      : prisma.user.findUniqueOrThrow({
          where: { id: user.id },
          select: { id: true, name: true, email: true, plan: true, avatarColor: true, createdAt: true },
        }),
  ]);

  return json({ settings, account });
});
