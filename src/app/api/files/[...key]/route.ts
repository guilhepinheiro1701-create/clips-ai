/**
 * Local-storage file serving.
 *
 * Two independent authorisations are accepted:
 *   - a signed URL (HMAC over key + expiry), which is what the app mints for
 *     <video> and <img> tags, and
 *   - a live session that owns the key's `users/{id}/` prefix.
 *
 * Range requests are honoured, which is what lets the browser seek in a video
 * without downloading the whole file first.
 */
import { Readable } from 'node:stream';
import { getCurrentUser } from '@/lib/auth';
import { env } from '@/lib/env';
import { errorResponse } from '@/lib/api';
import { AppError, errors } from '@/lib/errors';
import { getStorage, keyBelongsToUser, ObjectNotFoundError } from '@/storage';
import { guessContentType, verifyKeySignature } from '@/storage/local';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ key: string[] }> }) {
  try {
    if (env.STORAGE_DRIVER !== 'local') {
      // With S3 the browser is sent a presigned URL and never touches this route.
      throw errors.notFound('File');
    }

    const { key: segments } = await context.params;
    const key = segments.map((s) => decodeURIComponent(s)).join('/');

    if (!key || key.includes('..') || key.includes('\0')) {
      throw new AppError('validation_error', 'Invalid file path.');
    }

    const url = new URL(req.url);
    const expires = Number(url.searchParams.get('expires') ?? 0);
    const signature = url.searchParams.get('signature') ?? '';

    let authorized = Boolean(signature) && verifyKeySignature(key, expires, signature);

    if (!authorized) {
      const user = await getCurrentUser();
      authorized = Boolean(user && keyBelongsToUser(key, user.id));
    }

    if (!authorized) throw errors.forbidden('That file link is invalid or has expired.');

    const storage = getStorage();
    const meta = await storage.head(key);
    if (!meta) throw errors.notFound('File');

    const contentType = guessContentType(key);
    const rangeHeader = req.headers.get('range');

    // Range request: serve the requested slice with a 206.
    if (rangeHeader) {
      const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
      if (match) {
        const size = meta.sizeBytes;
        let start = match[1] ? Number(match[1]) : 0;
        let end = match[2] ? Number(match[2]) : size - 1;

        // A suffix range ("bytes=-500") means the last N bytes.
        if (!match[1] && match[2]) {
          start = Math.max(0, size - Number(match[2]));
          end = size - 1;
        }

        if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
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
            'cache-control': 'private, max-age=3600',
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
        'cache-control': 'private, max-age=3600',
        // Media is displayed inline; anything else downloads.
        'content-disposition': contentType.startsWith('video/') || contentType.startsWith('image/')
          ? 'inline'
          : `attachment; filename="${key.split('/').pop()?.replace(/"/g, '') ?? 'file'}"`,
        'x-content-type-options': 'nosniff',
      },
    });
  } catch (err) {
    if (err instanceof ObjectNotFoundError) return errorResponse(errors.notFound('File'));
    return errorResponse(err);
  }
}
