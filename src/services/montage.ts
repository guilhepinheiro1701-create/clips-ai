/**
 * Montages: a project's rendered clips joined into one video.
 *
 * Joining finished renders is a single ffmpeg pass, so it runs in this
 * process beside the request that asked for it rather than through the job
 * queues; its row records progress, and a montage left RUNNING by a restart
 * is marked failed the next time anyone looks.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { JobStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { AppError, errors } from '@/lib/errors';
import { getStorage } from '@/storage';
import { buildMontage, type MontageTransition } from '@/video/montage';
import { ASPECT_DIMENSIONS, type AspectRatio } from '@/types';

const MAX_CLIPS = 30;
/** A RUNNING montage whose row has not moved for this long was cut off by a restart. */
const STALE_MS = 15 * 60 * 1000;
const running = new Set<string>();

export interface MontageRequest {
  clipIds: string[];
  transition: MontageTransition;
  name?: string;
}

/** The latest finished render of each clip, in the requested order, all in one aspect ratio. */
async function rendersFor(projectId: string, clipIds: string[]) {
  const clips = await prisma.clip.findMany({
    where: { id: { in: clipIds }, projectId },
    include: {
      renderJobs: {
        where: { status: JobStatus.COMPLETED, outputKey: { not: null } },
        orderBy: { finishedAt: 'desc' },
        take: 3,
      },
    },
  });
  const byId = new Map(clips.map((c) => [c.id, c]));
  return clipIds.map((id) => byId.get(id)).filter((c): c is NonNullable<typeof c> => Boolean(c));
}

export const montageService = {
  async create(userId: string, projectId: string, req: MontageRequest) {
    const ids = [...new Set(req.clipIds)].slice(0, MAX_CLIPS);
    if (ids.length < 2) throw errors.validation('Pick at least two clips for a montage.');
    const clips = await rendersFor(projectId, ids);
    if (clips.length !== ids.length) throw errors.notFound('Clip');
    const unrendered = clips.filter((c) => !c.renderJobs.length);
    if (unrendered.length) {
      throw new AppError('conflict', `Render ${unrendered.length === 1 ? 'this clip' : 'these clips'} first: ${unrendered.map((c) => `"${c.title}"`).join(', ')}.`);
    }
    // One aspect ratio for the whole reel: the first clip's.
    const aspect = clips[0].renderJobs[0].aspectRatio as AspectRatio;
    const mismatched = clips.filter((c) => !c.renderJobs.some((r) => r.aspectRatio === aspect));
    if (mismatched.length) {
      throw errors.validation(`Every clip needs a ${aspect} render; ${mismatched.map((c) => `"${c.title}"`).join(', ')} ${mismatched.length === 1 ? 'has' : 'have'} none.`);
    }

    const montage = await prisma.montage.create({
      data: {
        userId,
        projectId,
        name: (req.name?.trim() || `Compilação de ${ids.length} clipes`).slice(0, 120),
        clipIds: ids,
        aspectRatio: aspect,
        transition: req.transition,
        status: JobStatus.PENDING,
      },
    });
    void this.run(montage.id).catch(() => {});
    return montage;
  },

  async run(id: string): Promise<void> {
    if (running.has(id)) return;
    running.add(id);
    const montage = await prisma.montage.findUniqueOrThrow({ where: { id } });
    const storage = getStorage();
    const locals: Array<{ cleanup: () => Promise<void> }> = [];
    const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-montage-'));
    try {
      await prisma.montage.update({ where: { id }, data: { status: JobStatus.RUNNING, progress: 0, errorMessage: null } });
      const clipIds = montage.clipIds as string[];
      const clips = await rendersFor(montage.projectId, clipIds);
      const paths: string[] = [];
      for (const clip of clips) {
        const render = clip.renderJobs.find((r) => r.aspectRatio === montage.aspectRatio);
        if (!render?.outputKey) throw new AppError('conflict', `"${clip.title}" no longer has a ${montage.aspectRatio} render.`);
        const local = await storage.toLocalPath(render.outputKey);
        locals.push(local);
        paths.push(local.path);
      }
      const size = ASPECT_DIMENSIONS[montage.aspectRatio as AspectRatio] ?? ASPECT_DIMENSIONS['9:16'];
      const outputPath = path.join(dir, 'montage.mp4');
      let last = 0;
      const { durationSec } = await buildMontage({
        paths,
        outputPath,
        width: size.width,
        height: size.height,
        transition: montage.transition === 'cut' ? 'cut' : 'fade',
        onProgress: (f) => {
          if (f - last < 0.05) return;
          last = f;
          void prisma.montage.update({ where: { id }, data: { progress: Math.round(f * 100) } }).catch(() => {});
        },
      });
      const key = `users/${montage.userId}/projects/${montage.projectId}/montages/${id}.mp4`;
      const stored = await storage.putFile(key, outputPath, 'video/mp4');
      await prisma.montage.update({
        where: { id },
        data: { status: JobStatus.COMPLETED, progress: 100, outputKey: key, durationSec, sizeBytes: BigInt(stored.sizeBytes ?? 0) },
      });
    } catch (err) {
      await prisma.montage
        .update({ where: { id }, data: { status: JobStatus.FAILED, errorMessage: (err as Error).message.slice(0, 500) } })
        .catch(() => {});
    } finally {
      running.delete(id);
      for (const l of locals) await l.cleanup().catch(() => {});
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  },

  async list(userId: string, projectId: string) {
    const rows = await prisma.montage.findMany({ where: { userId, projectId }, orderBy: { createdAt: 'desc' }, take: 20 });
    const storage = getStorage();
    return Promise.all(
      rows.map(async (m) => {
        // Cut off by a restart: say so instead of spinning for ever.
        if ((m.status === JobStatus.RUNNING || m.status === JobStatus.PENDING) && !running.has(m.id) && Date.now() - m.updatedAt.getTime() > STALE_MS) {
          m = await prisma.montage.update({
            where: { id: m.id },
            data: { status: JobStatus.FAILED, errorMessage: 'Interrupted by a restart. Make it again.' },
          });
        }
        return {
          ...m,
          sizeBytes: Number(m.sizeBytes),
          url: m.outputKey ? (await storage.getSignedUrl(m.outputKey, 6 * 3600)).url : null,
        };
      }),
    );
  },

  async remove(userId: string, id: string) {
    const m = await prisma.montage.findFirst({ where: { id, userId } });
    if (!m) throw errors.notFound('Montage');
    if (m.outputKey) await getStorage().delete(m.outputKey).catch(() => {});
    await prisma.montage.delete({ where: { id } });
  },
};
