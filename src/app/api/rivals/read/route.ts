/** POST: read every followed channel now. */
import { json, route } from '@/lib/api';
import { readRivals } from '@/rivals/service';

export const runtime = 'nodejs';
export const maxDuration = 300;

export const POST = route(async ({ user }) => json(await readRivals({ userId: user.id, all: true })));
