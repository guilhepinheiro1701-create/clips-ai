/** Remove an example from a preset, or analyse a failed one again. */
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';
import { json, route } from '@/lib/api';
import { enqueueExample } from '@/services/learning';
import { getStorage } from '@/storage';

export const runtime = 'nodejs';

async function owned(profileId: string, exampleId: string, userId: string) {
  const example = await prisma.learningExample.findFirst({ where: { id: exampleId, profileId, profile: { userId } } });
  if (!example) throw errors.notFound('Example');
  return example;
}

export const DELETE = route<{ id: string; exampleId: string }>(async ({ user, params }) => {
  const example = await owned(params.id, params.exampleId, user.id);
  await prisma.learningExample.delete({ where: { id: example.id } });
  if (example.fileKey) await getStorage().delete(example.fileKey).catch(() => {});
  return json({ deleted: true });
});

export const POST = route<{ id: string; exampleId: string }>(async ({ user, params }) => {
  const example = await owned(params.id, params.exampleId, user.id);
  await prisma.learningExample.update({ where: { id: example.id }, data: { status: 'pending', error: null } });
  enqueueExample(example.id);
  return json({ requeued: true });
});
