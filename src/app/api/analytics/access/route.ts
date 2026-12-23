/** Which numbers each connected account may read, and the permission that opens the others. */
import { json, route } from '@/lib/api';
import { analyticsAccess } from '@/services/analytics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async ({ user }) => json(await analyticsAccess(user.id)));
