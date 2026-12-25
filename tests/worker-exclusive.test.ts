/** WORKER_EXCLUSIVE: one job at a time, counting processing and renders together. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetEnvCache } from '@/lib/env';

const queue = vi.hoisted(() => ({ renders: [] as string[], jobs: [] as string[], active: 0, peak: 0, order: [] as string[] }));

// An analysis: three AI calls, asking before each whether it may go on.
const analysis = vi.hoisted(() => ({ run: null as null | (() => Promise<void>) }));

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
    job: {
      findMany: async () => [],
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === 'long' ? { id: 'long', projectId: 'p', type: 'PROCESS', attempts: 1, maxAttempts: 3, cancelRequested: false } : work(where.id),
    },
    jobStep: { findMany: async () => [] },
    renderJob: { findMany: async () => [], findUnique: ({ where }: { where: { id: string } }) => work(where.id) },
  },
}));
vi.mock('@/services/jobs', async (original) => ({
  ...(await original<object>()),
  claimNextJob: async () => queue.jobs.shift() ?? null,
  claimNextRenderJob: async () => queue.renders.shift() ?? null,
  rendersWaiting: async () => queue.renders.length > 0,
  isCancelRequested: async () => false,
  heartbeat: async () => true,
  logJob: async () => {},
  completeJob: async () => {},
  pruneJobLogs: async () => {},
}));
vi.mock('@/workers/pipeline', async (original) => ({
  ...(await original<object>()),
  runPipeline: async () => {
    await analysis.run!();
    return { clipsCreated: 0 };
  },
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

  it('lets renders through between two AI calls of a long analysis', async () => {
    const { meteredProvider } = await import('@/ai/meter');
    let calls = 0;
    const ai = meteredProvider({
      completeJson: async () => {
        await work(`ai-${++calls}`);
        // Asked for while the first call is being answered.
        if (calls === 1) queue.renders.push('render-1', 'render-2');
        return {};
      },
    } as never);
    analysis.run = async () => {
      for (let i = 0; i < 3; i++) await ai.completeJson({} as never);
    };
    Object.assign(queue, { renders: [], jobs: ['long'], active: 0, peak: 0, order: [] });
    process.env.WORKER_EXCLUSIVE = 'true';
    process.env.WORKER_POLL_MS = '5';
    resetEnvCache();
    const { startWorker } = await import('@/workers/runner');
    const worker = startWorker();
    await vi.waitFor(() => expect(queue.order).toHaveLength(5), { timeout: 5000 });
    await worker.stop();
    expect(queue.order).toEqual(['ai-1', 'render-1', 'render-2', 'ai-2', 'ai-3']);
    expect(queue.peak).toBe(1);
  });
});
