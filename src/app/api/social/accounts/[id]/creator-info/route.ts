/** TikTok's creator_info: the privacy levels and limits this account may post with right now. */
import { json, route } from '@/lib/api';
import { tiktokCreatorInfo } from '@/social/service';

export const runtime = 'nodejs';

export const GET = route<{ id: string }>(async ({ user, params }) => json({ creator: await tiktokCreatorInfo(user.id, params.id) }));
