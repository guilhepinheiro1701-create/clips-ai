/** Remove a track from the music library. Clips that used it render without music. */
import { prisma } from '@/lib/db';
import { json, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { getStorage } from '@/storage';

export const runtime = 'nodejs';

export const DELETE = route<{ id: string }>(async ({ user, params }) => {
  const track = await prisma.musicTrack.findFirst({ where: { id: params.id, userId: user.id } });
  if (!track) throw errors.notFound('Track');
  if (track.storageKey) await getStorage().delete(track.storageKey).catch(() => {});
  await prisma.musicTrack.delete({ where: { id: track.id } });
  return json({ ok: true });
});
