import { prisma } from '@/lib/db';
import { json, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { getStorage } from '@/storage';

export const runtime = 'nodejs';

/** Mint a short-lived download URL and count the download. */
export const POST = route<{ id: string }>(async ({ user, params }) => {
  const record = await prisma.export.findFirst({
    where: { id: params.id, userId: user.id },
    include: { clip: { select: { title: true } } },
  });
  if (!record) throw errors.notFound('Export');

  const storage = getStorage();
  if (!(await storage.exists(record.storageKey))) {
    throw errors.notFound('The exported file is no longer in storage');
  }

  const { url, expiresAt } = await storage.getSignedUrl(record.storageKey, 900);

  await prisma.export.update({
    where: { id: record.id },
    data: { downloadCount: { increment: 1 } },
  });

  const safeTitle = record.clip.title.replace(/[^a-zA-Z0-9 _-]/g, '').trim().slice(0, 60) || 'clip';

  return json({ url, expiresAt, filename: `${safeTitle}.${record.format}` });
});
