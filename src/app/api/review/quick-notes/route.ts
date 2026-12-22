/**
 * GET/PUT /api/review/quick-notes — the owner's quick responses for fix
 * requests ({ id, title, text }, in order). PUT replaces the whole list.
 */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { QUICK_NOTES_MAX, quickNotes, setQuickNotes } from '@/social/quick-notes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  notes: z
    .array(z.object({ id: z.string().max(40).optional(), title: z.string().max(40), text: z.string().max(2000) }))
    .max(QUICK_NOTES_MAX),
});

export const GET = route(async ({ user }) => json({ notes: await quickNotes(user.id) }));

export const PUT = route(async ({ req, user }) => json({ notes: await setQuickNotes(user.id, (await parseBody(req, schema)).notes) }));
