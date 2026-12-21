/** POST /api/viewx/sync — read Viewx now and keep the snapshot. */
import { json, route } from '@/lib/api';
import { syncViewx } from '@/viewx/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = route(async () => json({ sync: await syncViewx() }));
