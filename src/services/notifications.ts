/**
 * NotificationService — the in-app inbox.
 */
import 'server-only';
import { NotificationLevel, type Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { pushNews } from './fcm';

/** What happened. The phone app has a switch for each. "draft" is a TikTok post that waits in its inbox. */
export type NotificationKind = 'published' | 'draft' | 'failed' | 'review' | 'project' | 'project_failed' | 'render' | 'render_failed' | 'goal' | 'daily' | 'claude' | 'rival';

export interface NotificationData {
  clipId?: string | null;
  postId?: string;
  platform?: string;
  /** The clip's own title, the same for every platform. */
  clipTitle?: string;
  thumbnailKey?: string | null;
  url?: string | null;
  /** Platforms this clip is still on its way to, so a phone can hold one message for all of them. */
  waiting?: string[];
}

export interface NotifyInput {
  kind?: NotificationKind;
  data?: NotificationData;
  userId: string;
  level?: NotificationLevel;
  title: string;
  body?: string;
  href?: string;
}

export class NotificationService {
  async notify(input: NotifyInput) {
    const made = await prisma.notification
      .create({
        data: {
          userId: input.userId,
          level: input.level ?? NotificationLevel.INFO,
          title: input.title.slice(0, 200),
          body: (input.body ?? '').slice(0, 1000),
          href: input.href,
          kind: input.kind,
          ...(input.data ? { data: input.data as Prisma.InputJsonValue } : {}),
        },
      })
      .catch(() => null); // Never let a notification failure break the caller.
    // Not waited for: Google may take seconds to answer.
    if (made) void pushNews(made);
    return made;
  }

  async list(userId: string, limit = 30) {
    return prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  /** Everything since `after`, oldest first. The phone may see one twice (same millisecond) and drops it by id. */
  async since(userId: string, after: Date) {
    return prisma.notification.findMany({ where: { userId, createdAt: { gte: after } }, orderBy: { createdAt: 'asc' }, take: 100 });
  }

  /** The phone app is listening: remembered at most once an hour. */
  async appSeen(userId: string) {
    const s = await prisma.userSettings.findUnique({ where: { userId }, select: { appSeenAt: true } });
    if (s?.appSeenAt && Date.now() - s.appSeenAt.getTime() < 3600_000) return;
    const appSeenAt = new Date();
    await prisma.userSettings.upsert({ where: { userId }, create: { userId, appSeenAt }, update: { appSeenAt } });
  }

  async unreadCount(userId: string) {
    return prisma.notification.count({ where: { userId, readAt: null } });
  }

  async markRead(userId: string, ids?: string[]) {
    return prisma.notification.updateMany({
      where: { userId, readAt: null, ...(ids?.length ? { id: { in: ids } } : {}) },
      data: { readAt: new Date() },
    });
  }

  async clear(userId: string) {
    return prisma.notification.deleteMany({ where: { userId } });
  }

  /** Keep the inbox bounded. */
  async prune(userId: string, keep = 200) {
    const total = await prisma.notification.count({ where: { userId } });
    if (total <= keep) return;
    const cutoff = await prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      skip: keep,
      take: 1,
      select: { createdAt: true },
    });
    if (cutoff[0]) {
      await prisma.notification.deleteMany({ where: { userId, createdAt: { lt: cutoff[0].createdAt } } });
    }
  }
}

export const notificationService = new NotificationService();
