/** One frame of a draft that is not saved, drawn as the export draws it: what the phone's editor shows while paused. */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { parseBody, route } from '@/lib/api';
import { requireOwnedClip } from '@/services/projects';
import { draftFrame, draftSchema } from '@/services/clip-draft';

export const runtime = 'nodejs';
export const maxDuration = 120;

const schema = z.object({ draft: draftSchema, time: z.number().min(0).max(36_000), width: z.number().int().min(120).max(1080).default(540) });

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const clip = await requireOwnedClip(params.id, user.id);
  const { draft, time, width } = await parseBody(req, schema);
  const image = await draftFrame(clip.id, draft, time, width, req.signal);
  return new NextResponse(new Uint8Array(image), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } });
});
