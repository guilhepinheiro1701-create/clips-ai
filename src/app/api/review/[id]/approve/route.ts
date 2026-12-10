/** "Aprovar": the owner approves the edit and its text, and Claude picks when to post it. */
import { json, route } from '@/lib/api';
import { approveReview } from '@/social/review';

export const runtime = 'nodejs';

export const POST = route<{ id: string }>(async ({ user, params }) => json({ item: await approveReview(user.id, params.id) }));
