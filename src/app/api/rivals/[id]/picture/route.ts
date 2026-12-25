/**
 * GET /api/rivals/:id/picture[?video=]: a channel's or video's picture, passed on from Instagram's or TikTok's own
 * servers, which refuse to show it inside another site. The address comes from the last reading, never from the request.
 */
import { NextResponse } from 'next/server';
import { route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { fetchPicture } from '@/rivals/read';
import { pictureUrl } from '@/rivals/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route<{ id: string }>(async ({ req, user, params }) => {
  const file = await fetchPicture(await pictureUrl(user.id, params.id, req.nextUrl.searchParams.get('video')));
  if (!file) throw errors.notFound('Picture');
  return new NextResponse(new Uint8Array(file.body), { headers: { 'content-type': file.type, 'cache-control': 'private, max-age=21600', 'x-content-type-options': 'nosniff' } });
});
