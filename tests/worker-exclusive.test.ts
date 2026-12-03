/** WORKER_EXCLUSIVE: one job at a time, counting processing and renders together. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetEnvCache } from '@/lib/env';

const queue = vi.hoisted(() => ({ renders: [] as string[], jobs: [] as string[], active: 0, peak: 0, order: [] as string[] }));

const work = vi.hoisted(() => async (id: string) => {
  queue.order.push(id);
  queue.active++;
  queue.peak = Math.max(queue.peak, queue.active);
  await new Promise((r) => setTimeout(r, 80));
  queue.active--;
  return null;
});

vi.mock('@/lib/db', () => ({
  // Both runners start by loading their row; returning none ends the job there.
  prisma: {
    job: { findUnique: ({ where }: { where: { id: string } }) => work(where.id) },
    renderJob: { findUnique: ({ where }: { where: { id: string } }) => work(where.id) },
  },
}));
vi.mock('@/services/jobs', async (original) => ({
  ...(await original<object>()),
  claimNextJob: async () => queue.jobs.shift() ?? null,
  claimNextRenderJob: async () => queue.renders.shift() ?? null,
}));

async function drain(exclusive: boolean) {
  Object.assign(queue, { renders: ['render-1', 'render-2'], jobs: ['video-1', 'video-2'], active: 0, peak: 0, order: [] });
  process.env.WORKER_EXCLUSIVE = String(exclusive);
  process.env.WORKER_POLL_MS = '5';
  resetEnvCache();
  const { startWorker } = await import('@/workers/runner');
  const worker = startWorker();
  await vi.waitFor(() => expect(queue.order).toHaveLength(4), { timeout: 5000 });
  await worker.stop();
}

afterEach(() => {
  delete process.env.WORKER_EXCLUSIVE;
  delete process.env.WORKER_POLL_MS;
  resetEnvCache();
});

describe('WORKER_EXCLUSIVE', () => {
  it('runs one job at a time, renders first', async () => {
    await drain(true);
    expect(queue.peak).toBe(1);
    expect(queue.order).toEqual(['render-1', 'render-2', 'video-1', 'video-2']);
  });

  it('leaves the two queues independent when off', async () => {
    await drain(false);
    expect(queue.peak).toBeGreaterThan(1);
  });
});
