/** Delete a montage and its file. */
import { json, route } from '@/lib/api';
import { montageService } from '@/services/montage';

export const runtime = 'nodejs';

export const DELETE = route<{ id: string }>(async ({ user, params }) => {
  await montageService.remove(user.id, params.id);
  return json({ ok: true });
});
