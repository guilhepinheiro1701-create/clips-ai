/**
 * The cookies.txt yt-dlp sends to YouTube (src/video/cookies.ts). Its content
 * is never returned, only whether it is there and which sites it covers. It
 * is the owner's browser session, so only the owner or an admin may set it.
 */
import { z } from 'zod';
import { env } from '@/lib/env';
import { errors } from '@/lib/errors';
import { json, parseBody, route } from '@/lib/api';
import type { SessionUser } from '@/lib/auth';
import { CookiesFormatError, MAX_COOKIES_BYTES, cookiesStatus, deleteCookies, saveCookies } from '@/video/cookies';

export const runtime = 'nodejs';

const bodySchema = z.object({ text: z.string().min(1).max(MAX_COOKIES_BYTES) });

function assertCanChange(user: SessionUser) {
  if (!env.SINGLE_USER && user.role !== 'ADMIN') throw errors.forbidden('Only the owner can change the YouTube cookies.');
  if (!env.YTDLP_COOKIES_FILE) throw errors.validation('YTDLP_COOKIES_FILE is not set on this server.');
}

export const GET = route(async () => json(await cookiesStatus()));

export const PUT = route(async ({ req, user }) => {
  assertCanChange(user);
  const { text } = await parseBody(req, bodySchema);
  try {
    return json(await saveCookies(text));
  } catch (err) {
    if (err instanceof CookiesFormatError) throw errors.validation(err.message);
    throw err;
  }
});

export const DELETE = route(async ({ user }) => {
  assertCanChange(user);
  return json(await deleteCookies());
});
