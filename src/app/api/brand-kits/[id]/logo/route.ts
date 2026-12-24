/**
 * Brand logo / watermark upload.
 *
 * Images get the same treatment videos do: bounded size, extension check and a
 * magic-byte check, because "it says .png" is not evidence that it is a PNG.
 */
import { prisma } from '@/lib/db';
import { json, route } from '@/lib/api';
import { AppError, errors } from '@/lib/errors';
import { getStorage, storageKeys } from '@/storage';

export const runtime = 'nodejs';

const MAX_LOGO_BYTES = 5 * 1024 * 1024;

const IMAGE_SIGNATURES: Array<{ bytes: number[]; ext: string; type: string }> = [
  { bytes: [0x89, 0x50, 0x4e, 0x47], ext: 'png', type: 'image/png' },
  { bytes: [0xff, 0xd8, 0xff], ext: 'jpg', type: 'image/jpeg' },
  { bytes: [0x52, 0x49, 0x46, 0x46], ext: 'webp', type: 'image/webp' }, // RIFF….WEBP
];

function sniffImage(buf: Buffer): { ext: string; type: string } | null {
  for (const sig of IMAGE_SIGNATURES) {
    if (sig.bytes.every((b, i) => buf[i] === b)) {
      if (sig.ext === 'webp' && buf.subarray(8, 12).toString('ascii') !== 'WEBP') continue;
      return { ext: sig.ext, type: sig.type };
    }
  }
  return null;
}

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const kit = await prisma.brandKit.findFirst({ where: { id: params.id, userId: user.id } });
  if (!kit) throw errors.notFound('Brand kit');

  const declared = Number(req.headers.get('content-length') ?? 0);
  if (declared > MAX_LOGO_BYTES) {
    throw new AppError('file_too_large', 'Logos must be 5 MB or smaller.');
  }

  const buffer = Buffer.from(await req.arrayBuffer());
  if (!buffer.length) throw errors.validation('The upload was empty.');
  if (buffer.length > MAX_LOGO_BYTES) {
    throw new AppError('file_too_large', 'Logos must be 5 MB or smaller.');
  }

  const sniffed = sniffImage(buffer);
  if (!sniffed) {
    throw new AppError('invalid_format', 'Upload a PNG, JPEG or WebP image.');
  }

  // A new name every time: files are cached for good, so the old picture would stay on screen.
  const storage = getStorage();
  const key = storageKeys.brandAsset(user.id, `logo-${kit.id}-${Date.now()}.${sniffed.ext}`);

  await storage.putBuffer(key, buffer, sniffed.type);
  const updated = await prisma.brandKit.update({ where: { id: kit.id }, data: { logoKey: key } });
  // The old file goes only once the new one is in place.
  if (kit.logoKey) await storage.delete(kit.logoKey).catch(() => {});
  const url = (await storage.getSignedUrl(key, 3600)).url;

  return json({ brandKit: updated, url });
}, { rateLimit: 'upload' });

export const DELETE = route<{ id: string }>(async ({ user, params }) => {
  const kit = await prisma.brandKit.findFirst({ where: { id: params.id, userId: user.id } });
  if (!kit) throw errors.notFound('Brand kit');

  if (kit.logoKey) await getStorage().delete(kit.logoKey).catch(() => {});
  const updated = await prisma.brandKit.update({
    where: { id: kit.id },
    data: { logoKey: null, watermarkEnabled: false },
  });

  return json({ brandKit: updated });
});
