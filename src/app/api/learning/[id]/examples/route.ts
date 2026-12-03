/** Add an example to a learning preset; it is analysed in the background. */
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';
import { json, parseBody, route } from '@/lib/api';
import { enqueueExample } from '@/services/learning';
import { isSupportedPlatform } from '@/video/ytdlp';

export const runtime = 'nodejs';

const bodySchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('url'), label: z.enum(['want', 'avoid']).default('want'), url: z.string().url().max(2000) }),
  z.object({
    type: z.literal('text'),
    label: z.enum(['want', 'avoid']).default('want'),
    title: z.string().trim().max(120).optional(),
    text: z.string().trim().min(20, 'Write at least a sentence.').max(20_000),
  }),
]);

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const profile = await prisma.learningProfile.findFirst({ where: { id: params.id, userId: user.id } });
  if (!profile) throw errors.notFound('Learning preset');
  const body = await parseBody(req, bodySchema);
  if (body.type === 'url' && !isSupportedPlatform(body.url)) {
    throw errors.validation('That site is not one ClipForge can import from (YouTube, Twitch, Kick, TikTok and others).');
  }
  const example = await prisma.learningExample.create({
    data:
      body.type === 'url'
        ? { profileId: profile.id, type: 'url', label: body.label, sourceUrl: body.url }
        : { profileId: profile.id, type: 'text', label: body.label, title: body.title || null, text: body.text },
  });
  await prisma.learningProfile.update({ where: { id: profile.id }, data: { updatedAt: new Date() } });
  enqueueExample(example.id);
  return json({ example }, { status: 201 });
});
