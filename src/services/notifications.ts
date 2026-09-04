/**
 * NotificationService — the in-app inbox.
 */
import 'server-only';
import { NotificationLevel } from '@prisma/client';
import { prisma } from '@/lib/db';

export interface NotifyInput {
  userId: string;
  level?: NotificationLevel;
  title: string;
  body?: string;
  href?: string;
}

export class NotificationService {
  async notify(input: NotifyInput) {
    return prisma.notification
      .create({
        data: {
          userId: input.userId,
          level: input.level ?? NotificationLevel.INFO,
          title: input.title.slice(0, 200),
          body: (input.body ?? '').slice(0, 1000),
          href: input.href,
        },
      })
      .catch(() => null); // Never let a notification failure break the caller.
  }

  async list(userId: string, limit = 30) {
    return prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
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
