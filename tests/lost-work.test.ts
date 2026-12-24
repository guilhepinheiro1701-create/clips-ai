import { beforeEach, describe, expect, it, vi } from 'vitest';

const old = new Date(Date.now() - 3600_000);
const row = (id: string, over: object) => ({ id, projectId: `p-${id}`, clipId: `c-${id}`, type: 'VIDEO_PROCESSING', status: 'PENDING', attempts: 0, maxAttempts: 3, cancelRequested: false, heartbeatAt: old, ...over });
const t = vi.hoisted(() => ({ jobs: [] as object[], renders: [] as object[], updates: [] as Array<{ table: string; id: string; status: string }> }));
vi.mock('@/lib/db', () => {
  const table = (name: string, list?: () => object[]) => ({
    findMany: async () => list?.() ?? [],
    update: async ({ where, data }: { where: { id: string }; data: { status: string } }) => void t.updates.push({ table: name, id: where.id, status: data.status }),
    updateMany: async () => ({ count: 0 }),
  });
  return { prisma: { job: table('job', () => t.jobs), renderJob: table('render', () => t.renders), project: table('project'), clip: table('clip'), jobStep: table('step') } };
});

import { closeLostWork } from '@/services/jobs';

describe('closeLostWork', () => {
  beforeEach(() => { t.jobs = []; t.renders = []; t.updates = []; });

  it('leaves work a worker will still take', async () => {
    t.jobs = [row('a', { attempts: 2 })];
    t.renders = [row('b', { maxAttempts: 2, attempts: 1 })];
    expect(await closeLostWork()).toEqual({ jobs: 0, renders: 0 });
    expect(t.updates).toEqual([]);
  });

  it('ends what died on its last attempt or was being cancelled, and frees the project and the clip', async () => {
    t.jobs = [row('a', { attempts: 3 }), row('b', { cancelRequested: true }), row('v', { type: 'VOD_EDIT', attempts: 3 })];
    t.renders = [row('r', { maxAttempts: 2, attempts: 2, status: 'RUNNING' }), row('s', { cancelRequested: true })];
    expect(await closeLostWork()).toEqual({ jobs: 3, renders: 2 });
    expect(t.updates).toEqual([
      { table: 'job', id: 'a', status: 'FAILED' },
      { table: 'project', id: 'p-a', status: 'FAILED' },
      { table: 'job', id: 'b', status: 'CANCELLED' },
      { table: 'project', id: 'p-b', status: 'DRAFT' },
      { table: 'job', id: 'v', status: 'FAILED' },
      { table: 'render', id: 'r', status: 'FAILED' },
      { table: 'clip', id: 'c-r', status: 'FAILED' },
      { table: 'render', id: 's', status: 'CANCELLED' },
      { table: 'clip', id: 'c-s', status: 'READY' },
    ]);
  });
});
