import { json, route } from '@/lib/api';
import { deleteNote } from '@/social/review';

export const runtime = 'nodejs';

export const DELETE = route<{ id: string; noteId: string }>(async ({ user, params }) => json({ item: await deleteNote(user.id, params.id, params.noteId) }));
