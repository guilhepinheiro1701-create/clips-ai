/** What Settings shows about liking our own posts, from the account that posts and from the owner's other one. */
import 'server-only';
import { prisma } from '@/lib/db';
import { inPortuguese } from '@/lib/errors-pt';
import { LIKE_PLATFORMS, LIKE_SCOPES, likeSettings } from '@/social/like';
import { fanOf, fanTokens, tokensFor, type LikeRecord } from '@/social/service';
import type { Platform, Tokens } from '@/social/types';
import { grantedScopes } from './analytics';

/** The likes given since `from`, and why the last one failed, if it did. */
async function given(userId: string, platform: Platform, from: string, field: 'like' | 'fan') {
  const posts = await prisma.socialPost.findMany({
    where: { userId, platform, status: 'published', publishedAt: { gte: new Date(from) } },
    orderBy: { publishedAt: 'desc' }, take: 100, select: { options: true },
  });
  const records = posts.map((p) => (p.options as Partial<Record<'like' | 'fan', LikeRecord>> | null)?.[field]).filter((r): r is LikeRecord => Boolean(r));
  return { liked: records.filter((r) => r.done).length, problem: inPortuguese(records[0]?.error ?? null) };
}

/** `granted` is null when nobody asked (switched off) or the network did not say. */
export async function likeState(userId: string) {
  const on = await likeSettings(userId);
  return Promise.all(LIKE_PLATFORMS.map(async (platform) => {
    const scope = LIKE_SCOPES[platform]!;
    const allows = (tokens: Promise<Tokens>) => tokens.then((t) => grantedScopes(platform, t)).then((s) => s.has(scope), () => null);
    const other = await fanOf(userId, platform);
    const fan = other && {
      name: other.name, handle: other.handle, avatarUrl: other.avatarUrl, on: Boolean(other.on),
      granted: await allows(fanTokens(other)),
      ...(other.on ? await given(userId, platform, other.on, 'fan') : { liked: 0, problem: null }),
    };
    const base = { platform, on: Boolean(on[platform]), permission: scope.split('/').pop()!, granted: null as boolean | null, liked: 0, problem: null as string | null, fan };
    if (!on[platform]) return base;
    const account = await prisma.socialAccount.findFirst({ where: { userId, platform }, orderBy: { createdAt: 'asc' } });
    if (!account) return base;
    return { ...base, granted: await allows(tokensFor(account)), ...(await given(userId, platform, on[platform]!, 'like')) };
  }));
}
