/**
 * Stream a project's source video to its owner.
 *
 * A convenience wrapper over the storage layer so the player can use a stable
 * URL that never expires mid-scrub, while still being authorised per request.
 * Range requests are forwarded so seeking works.
 */
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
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

    // Which file this URL serves changes the moment the preview proxy is
    // ready: a 250 MB original becomes a much smaller re-encode under the same
    // address. A player mid-way through the original then asks for a byte
    // offset past the end of the preview and gets a 416 — or worse, splices
    // cached bytes from the two files together. An ETag that covers the key
    // and its size is what lets the browser notice the swap.
    const etag = `"${createHash('sha1')
      .update(`${key}:${meta.sizeBytes}:${meta.lastModified.getTime()}`)
      .digest('hex')
      .slice(0, 16)}"`;

    if (req.headers.get('if-none-match') === etag) {
      return new Response(null, { status: 304, headers: { etag, 'accept-ranges': 'bytes' } });
    }

    // If-Range is exactly the mechanism for this: the player says "only honour
    // my byte range if the file is still the one I started reading". When it
    // is not, the whole file comes back instead of a 416, and playback
    // restarts against the new file rather than breaking.
    const ifRange = req.headers.get('if-range');
    const rangeStillValid = !ifRange || ifRange === etag;

    const rangeHeader = rangeStillValid ? req.headers.get('range') : null;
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
            headers: { 'content-range': `bytes */${size}`, 'accept-ranges': 'bytes', etag },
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
            etag,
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
        etag,
        'cache-control': 'private, max-age=600',
      },
    });
  } catch (err) {
    if (err instanceof ObjectNotFoundError) return errorResponse(errors.notFound('Video file'));
    return errorResponse(err);
  }
}
