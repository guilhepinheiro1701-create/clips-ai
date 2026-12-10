import { json, route } from '@/lib/api';
import { deleteHandle } from '@/social/suggest';

export const runtime = 'nodejs';

export const DELETE = route<{ id: string }>(async ({ user, params }) => {
  await deleteHandle(user.id, params.id);
  return json({ ok: true });
});
