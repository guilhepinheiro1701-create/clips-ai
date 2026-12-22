/** The metrics panel's data: the latest Viewx snapshot and ClipForge's published posts (src/lib/metrics.ts). */
import "server-only";
import { prisma } from "@/lib/db";
import { metrics, type Metrics, type PostedVideo } from "@/lib/metrics";
import { latestSnapshot } from "@/viewx/service";

export async function metricsReport(userId: string, days: number): Promise<Metrics> {
  const [latest, rows] = await Promise.all([
    latestSnapshot(),
    prisma.socialPost.findMany({
      where: { userId, status: "published" },
      orderBy: { publishedAt: "desc" },
      take: 2000,
      select: { id: true, platform: true, title: true, caption: true, url: true, views: true, publishedAt: true, clipId: true, clip: { select: { title: true } } },
    }),
  ]);
  const posts: PostedVideo[] = rows.map((p) => ({
    id: p.id,
    platform: p.platform,
    title: p.title || p.clip?.title || p.caption.split("\n")[0]!.slice(0, 120),
    url: p.url,
    views: p.views,
    publishedAt: p.publishedAt?.toISOString() ?? null,
    clipId: p.clipId,
  }));
  return metrics(latest?.data ?? null, posts, days);
}
