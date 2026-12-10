/**
 * For a redirect URI that points at ClipForge itself (e.g. when it runs on
 * the same PC as the browser): finish connecting and go back to Postar.
 */
import { NextResponse } from 'next/server';
import { route } from '@/lib/api';
import { finishConnect } from '@/social/service';

export const runtime = 'nodejs';

export const GET = route(async ({ req, user }) => {
  const back = new URL('/post', req.nextUrl.origin);
  try {
    const account = await finishConnect(user.id, req.nextUrl.toString());
    back.searchParams.set('connected', account.platform);
  } catch (err) {
    back.searchParams.set('connectError', (err as Error).message.slice(0, 300));
  }
  return NextResponse.redirect(back);
});
