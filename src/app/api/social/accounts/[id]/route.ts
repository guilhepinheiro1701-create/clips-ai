/** Disconnect an account (its tokens are deleted; past posts stay in the history). */
import { json, route } from '@/lib/api';
import { removeAccount } from '@/social/service';

export const runtime = 'nodejs';

export const DELETE = route<{ id: string }>(async ({ user, params }) => {
  await removeAccount(user.id, params.id);
  return json({ ok: true });
});
