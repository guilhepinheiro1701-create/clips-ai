/** "Pedir correção": hand the item and its open notes to Claude. */
import { json, route } from '@/lib/api';
import { requestFix } from '@/social/review';

export const runtime = 'nodejs';

export const POST = route<{ id: string }>(async ({ user, params }) => json({ item: await requestFix(user.id, params.id) }));
