/** A note on an editing problem, optionally at a time in the clip. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { addNote } from '@/social/review';

export const runtime = 'nodejs';

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const b = await parseBody(req, z.object({ text: z.string().min(1).max(2000), atSec: z.number().min(0).max(86_400).nullish() }));
  return json({ item: await addNote(user.id, params.id, b) }, { status: 201 });
});
