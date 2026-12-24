/** What Settings shows about liking our own posts. */
import 'server-only';
import { prisma } from '@/lib/db';
import { inPortuguese } from '@/lib/errors-pt';
import { LIKE_PLATFORMS, LIKE_SCOPES, likeSettings } from '@/social/like';
import { tokensFor, type LikeRecord } from '@/social/service';
import { grantedScopes } from './analytics';

/** `granted` is null when nobody asked (switched off) or the network did not say. */
export async function likeState(userId: string) {
  const on = await likeSettings(userId);
  return Promise.all(LIKE_PLATFORMS.map(async (platform) => {
    const scope = LIKE_SCOPES[platform]!;
    const base = { platform, on: Boolean(on[platform]), permission: scope.split('/').pop()!, granted: null as boolean | null, liked: 0, problem: null as string | null };
    if (!on[platform]) return base;
    const account = await prisma.socialAccount.findFirst({ where: { userId, platform }, orderBy: { createdAt: 'asc' } });
    if (!account) return base;
    const granted = await tokensFor(account).then((t) => grantedScopes(platform, t)).then((s) => s.has(scope), () => null);
    const posts = await prisma.socialPost.findMany({
      where: { userId, platform, status: 'published', publishedAt: { gte: new Date(on[platform]!) } },
      orderBy: { publishedAt: 'desc' }, take: 100, select: { options: true },
    });
    const records = posts.map((p) => (p.options as { like?: LikeRecord } | null)?.like).filter((r): r is LikeRecord => Boolean(r));
    return { ...base, granted, liked: records.filter((r) => r.done).length, problem: inPortuguese(records[0]?.error ?? null) };
  }));
}
