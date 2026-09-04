/**
 * UsageService — monthly counters that back the Analytics page and plan limits.
 */
import 'server-only';
import { prisma } from '@/lib/db';
import { getStorage, storageKeys } from '@/storage';
import { planLimits } from '@/lib/auth';
import { AppError } from '@/lib/errors';
import type { Plan } from '@prisma/client';

export function currentPeriod(date = new Date()): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export interface UsageDelta {
  videosProcessed?: number;
  clipsGenerated?: number;
  clipsExported?: number;
  minutesProcessed?: number;
  renderSeconds?: number;
}

export class UsageService {
  async record(userId: string, delta: UsageDelta, period = currentPeriod()) {
    const increments = {
      videosProcessed: { increment: delta.videosProcessed ?? 0 },
      clipsGenerated: { increment: delta.clipsGenerated ?? 0 },
      clipsExported: { increment: delta.clipsExported ?? 0 },
      minutesProcessed: { increment: delta.minutesProcessed ?? 0 },
      renderSeconds: { increment: delta.renderSeconds ?? 0 },
    };

    return prisma.usage.upsert({
      where: { userId_period: { userId, period } },
      create: {
        userId,
        period,
        videosProcessed: delta.videosProcessed ?? 0,
        clipsGenerated: delta.clipsGenerated ?? 0,
        clipsExported: delta.clipsExported ?? 0,
        minutesProcessed: delta.minutesProcessed ?? 0,
        renderSeconds: delta.renderSeconds ?? 0,
      },
      update: increments,
    });
  }

  async forPeriod(userId: string, period = currentPeriod()) {
    return prisma.usage.findUnique({ where: { userId_period: { userId, period } } });
  }

  async history(userId: string, months = 6) {
    return prisma.usage.findMany({
      where: { userId },
      orderBy: { period: 'desc' },
      take: months,
    });
  }

  /** Recompute storage from the object store — the only authoritative source. */
  async refreshStorage(userId: string, period = currentPeriod()): Promise<number> {
    const bytes = await getStorage().usage(storageKeys.userPrefix(userId)).catch(() => 0);
    await prisma.usage.upsert({
      where: { userId_period: { userId, period } },
      create: { userId, period, storageBytes: BigInt(Math.round(bytes)) },
      update: { storageBytes: BigInt(Math.round(bytes)) },
    });
    return bytes;
  }

  /**
   * Enforce the plan's monthly video allowance before work starts.
   * Throws a 402-shaped error the UI turns into an upgrade prompt.
   */
  async assertCanProcessVideo(userId: string, plan: Plan) {
    const limits = planLimits(plan);
    const usage = await this.forPeriod(userId);
    const used = usage?.videosProcessed ?? 0;

    if (used >= limits.maxVideosPerMonth) {
      throw new AppError(
        'quota_exceeded',
        `You have processed ${used} of ${limits.maxVideosPerMonth} videos included in the ${plan} plan this month.`,
        { action: 'Upgrade your plan, or wait for the next billing period.' },
      );
    }
  }
}

export const usageService = new UsageService();
