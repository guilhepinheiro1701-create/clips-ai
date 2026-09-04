import { getCurrentUser } from '@/lib/auth';
import { json, publicRoute } from '@/lib/api';

export const runtime = 'nodejs';

export const GET = publicRoute(async () => {
  const user = await getCurrentUser();
  return json({ user });
});
