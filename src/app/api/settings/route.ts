import { factorWord } from '@/lib/words';
import { DEFAULT_SCORE_WEIGHTS, SCORE_FACTORS } from '@/types';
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
      select: { id: true, name: true, email: true, avatarColor: true, createdAt: true },
    }),
  ]);
  // What a new project's "Advanced" offers, for clients without this app's code.
  const scoreFactors = SCORE_FACTORS.map((key) => ({ key, word: factorWord(key), weight: DEFAULT_SCORE_WEIGHTS[key] }));
  return json({ settings, account, scoreFactors });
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
          select: { id: true, name: true, email: true, avatarColor: true, createdAt: true },
        })
      : prisma.user.findUniqueOrThrow({
          where: { id: user.id },
          select: { id: true, name: true, email: true, avatarColor: true, createdAt: true },
        }),
  ]);

  return json({ settings, account });
});
