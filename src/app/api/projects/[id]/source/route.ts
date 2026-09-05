/**
 * Stream a project's source video to its owner.
 *
 * A convenience wrapper over the storage layer so the player can use a stable
 * URL that never expires mid-scrub, while still being authorised per request.
 * Range requests are forwarded so seeking works.
 */
import { Readable } from 'node:stream';
import { prisma } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { errorResponse } from '@/lib/api';
import { errors } from '@/lib/errors';
import { getStorage, ObjectNotFoundError } from '@/storage';
import { guessContentType } from '@/storage/local';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await context.params;

    const video = await prisma.video.findFirst({
      where: { projectId: id, project: { userId: user.id } },
      select: { storageKey: true, previewKey: true, mimeType: true },
    });
    if (!video?.storageKey) throw errors.notFound('Video');

    const storage = getStorage();

    // Prefer the browser preview proxy: the original may be in a container the
    // browser cannot play, or have its moov atom at the end of the file, which
    // Chromium refuses to stream. `?variant=original` opts out.
    const wantOriginal = new URL(req.url).searchParams.get('variant') === 'original';
    let key = video.storageKey;
    let contentType = video.mimeType?.startsWith('video/')
      ? video.mimeType
      : guessContentType(video.storageKey);

    if (!wantOriginal && video.previewKey && (await storage.exists(video.previewKey))) {
      key = video.previewKey;
      contentType = guessContentType(video.previewKey);
    }

    const meta = await storage.head(key);
    if (!meta) throw errors.notFound('Video file');

    const rangeHeader = req.headers.get('range');
    if (rangeHeader) {
      const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
      if (match) {
        const size = meta.sizeBytes;
        let start = match[1] ? Number(match[1]) : 0;
        let end = match[2] ? Number(match[2]) : size - 1;
        if (!match[1] && match[2]) {
          start = Math.max(0, size - Number(match[2]));
          end = size - 1;
        }

        if (!Number.isFinite(start) || start >= size || start > end) {
          return new Response(null, {
            status: 416,
            headers: { 'content-range': `bytes */${size}`, 'accept-ranges': 'bytes' },
          });
        }

        end = Math.min(end, size - 1);
        const stream = await storage.getStream(key, { start, end });
        return new Response(Readable.toWeb(stream) as ReadableStream, {
          status: 206,
          headers: {
            'content-type': contentType,
            'content-length': String(end - start + 1),
            'content-range': `bytes ${start}-${end}/${size}`,
            'accept-ranges': 'bytes',
            'cache-control': 'private, max-age=600',
          },
        });
      }
    }

    const stream = await storage.getStream(key);
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        'content-type': contentType,
        'content-length': String(meta.sizeBytes),
        'accept-ranges': 'bytes',
        'cache-control': 'private, max-age=600',
      },
    });
  } catch (err) {
    if (err instanceof ObjectNotFoundError) return errorResponse(errors.notFound('Video file'));
    return errorResponse(err);
  }
}
