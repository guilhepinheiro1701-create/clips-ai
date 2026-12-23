/** One library item: read it (?wait= holds until its import is done), describe it, delete it. */
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { json, parseBody, route } from '@/lib/api';
import { deleteMedia, mediaDto, requireMedia, settle } from '@/services/media';

export const runtime = 'nodejs';
export const maxDuration = 120;

const schema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  note: z.string().trim().max(1000).optional(),
  tags: z.array(z.string().trim().toLowerCase().min(1).max(40)).max(20).optional(),
});

export const GET = route<{ id: string }>(async ({ req, user, params }) => {
  await requireMedia(user.id, params.id);
  await settle(params.id, Number(req.nextUrl.searchParams.get('wait')) || 0);
  return json({ media: await mediaDto(await requireMedia(user.id, params.id)) });
});

export const PATCH = route<{ id: string }>(async ({ req, user, params }) => {
  await requireMedia(user.id, params.id);
  const data = await parseBody(req, schema);
  return json({ media: await mediaDto(await prisma.mediaAsset.update({ where: { id: params.id }, data })) });
});

export const DELETE = route<{ id: string }>(async ({ user, params }) => {
  await deleteMedia(user.id, params.id);
  return json({ ok: true });
});
