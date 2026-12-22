/** GET /api/app/android — the phone app this server carries: version, checksum and where to fetch it. */
import { json, route } from '@/lib/api';
import { androidRelease } from '@/services/android-app';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async () => {
  const release = await androidRelease();
  return json(release ? { available: true, ...release, url: '/api/app/android/apk' } : { available: false });
});
