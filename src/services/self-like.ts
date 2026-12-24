/** What Settings shows about liking our own posts, from the account that posts and from the owner's other ones. */
import 'server-only';
import { prisma } from '@/lib/db';
import { inPortuguese } from '@/lib/errors-pt';
import { LIKE_PLATFORMS, LIKE_SCOPES, likeSettings } from '@/social/like';
import { LIKE_GUIDES } from '@/social/like-guides';
import { fanTokens, fansOf, likeRecord, tokensFor, type LikeRecord } from '@/social/service';
import type { Platform, Tokens } from '@/social/types';
import { grantedScopes } from './analytics';

/** The likes one account gave since `from`, and why the last one failed, if it did. */
async function given(userId: string, platform: Platform, from: string, fanId?: string) {
  const posts = await prisma.socialPost.findMany({
    where: { userId, platform, status: 'published', publishedAt: { gte: new Date(from) } },
    orderBy: { publishedAt: 'desc' }, take: 100, select: { options: true },
  });
  const records = posts.map((p) => likeRecord(p.options, fanId)).filter((r): r is LikeRecord => Boolean(r));
  return { liked: records.filter((r) => r.done).length, problem: inPortuguese(records[0]?.error ?? null) };
}

/** `granted` is null when nobody asked (switched off) or the network did not say. */
export async function likeState(userId: string) {
  const on = await likeSettings(userId);
  return Promise.all(LIKE_PLATFORMS.map(async (platform) => {
    const scope = LIKE_SCOPES[platform]!;
    const allows = (tokens: Promise<Tokens>) => tokens.then((t) => grantedScopes(platform, t)).then((s) => s.has(scope), () => null);
    const [accounts, others] = await Promise.all([
      prisma.socialAccount.findMany({ where: { userId, platform }, orderBy: { createdAt: 'asc' } }),
      fansOf(userId, platform),
    ]);
    const fans = await Promise.all(others.map(async (f) => ({
      id: f.externalId, name: f.name, handle: f.handle, avatarUrl: f.avatarUrl, on: Boolean(f.on),
      granted: await allows(fanTokens(f)),
      ...(f.on ? await given(userId, platform, f.on, f.externalId) : { liked: 0, problem: null }),
    })));
    const since = on[platform];
    const allowed = since ? await Promise.all(accounts.map((a) => allows(tokensFor(a)))) : [];
    return {
      platform, on: Boolean(since), permission: scope.split('/').pop()!, fans, guide: LIKE_GUIDES[platform]!,
      /** The accounts that post here: all of them like their own posts, or none. */
      accounts: accounts.map((a) => ({ name: a.name, handle: a.handle, avatarUrl: a.avatarUrl })),
      granted: allowed.includes(false) ? false : allowed.length && !allowed.includes(null) ? true : null,
      ...(since && accounts.length ? await given(userId, platform, since) : { liked: 0, problem: null as string | null }),
    };
  }));
}
