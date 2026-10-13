/**
 * Clip feedback against the database: what rendering, deleting and trimming
 * record, and the profile a new project is scored with.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '@/lib/db';
import { describeLearned, feedbackService } from '@/services/feedback';

const dbUp = await prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false);

describe.runIf(dbUp)('clip feedback', () => {
  const userIds: string[] = [];
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  });

  async function setup(vod: unknown = null) {
    const user = await prisma.user.create({
      data: { email: `feedback-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@clipforge.test`, name: 'Feedback', passwordHash: 'x' },
    });
    userIds.push(user.id);
    const project = await prisma.project.create({
      data: { userId: user.id, name: 'p', options: {}, video: { create: { originalName: 'v.mp4', mimeType: 'video/mp4', durationSec: 600, ...(vod ? { vod: vod as never } : {}) } } },
      include: { video: true },
    });
    const clip = async (i: number, factors: Record<string, number>) => {
      const c = await prisma.clip.create({
        data: { projectId: project.id, index: i, start: i * 40 + 10, end: i * 40 + 40, title: `c${i}`, score: { create: { total: 60, factors, weights: {} } } },
      });
      return { ...c, project: { userId: user.id, video: project.video } };
    };
    return { user, clip };
  }

  it('learns taste from renders and deletes, and edges from trims', async () => {
    const { user, clip } = await setup();
    for (let i = 0; i < 4; i++) await feedbackService.kept(await clip(i, { hook: 0.85 + i * 0.02, emotion: 0.5 }));
    for (let i = 4; i < 8; i++) await feedbackService.rejected(await clip(i, { hook: 0.3 + i * 0.02, emotion: 0.5 }));
    for (let i = 8; i < 11; i++) {
      const c = await clip(i, { hook: 0.5, emotion: 0.5 });
      await feedbackService.trimmed(c, { start: c.start - 2, end: c.end });
      // A second trim is measured from where the pipeline put it, not from the first trim.
      await feedbackService.trimmed({ ...c, start: c.start - 2 }, { start: c.start - 4, end: c.end + 1 });
    }

    const profile = await feedbackService.profile(user.id, 'video');
    expect(profile.counts).toEqual({ kept: 4, rejected: 4, trimmed: 3 });
    expect(profile.taste?.drivers[0]).toEqual({ factor: 'hook', direction: 1 });
    expect(profile.edges?.startOffset).toBeCloseTo(-4 * (3 / 7), 2);
    expect(profile.edges?.endOffset).toBeCloseTo(1 * (3 / 7), 2);
    expect(describeLearned(profile)).toMatch(/4 clips you kept over the 4 you deleted \(more opening hook/);
    expect(describeLearned(profile)).toMatch(/start earlier by 1\.7s/);

    // A stream profile is separate.
    expect((await feedbackService.profile(user.id, 'shorts')).counts.kept).toBe(0);
    expect(await feedbackService.reset(user.id)).toBe(11);
  });

  it('does not count deleting a rendered clip as a rejection, nor rendering twice as two', async () => {
    const { user, clip } = await setup({ mode: 'shorts' });
    const c = await clip(0, { chatSurge: 0.9 });
    await feedbackService.kept(c);
    await feedbackService.kept(c);
    await feedbackService.rejected(c);
    const rows = await prisma.clipFeedback.findMany({ where: { userId: user.id } });
    expect(rows.map((r) => r.kind)).toEqual(['kept']);
  });
});
