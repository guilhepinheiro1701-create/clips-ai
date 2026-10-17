/**
 * Server-sent job progress.
 *
 * The alternative — polling every second from every open tab — costs a database
 * round trip per tab per second. This streams instead, and only emits when the
 * job state actually changes, so an idle job costs one heartbeat every 20s.
 *
 * The stream closes itself when the job reaches a terminal state, and cleans up
 * if the client disconnects (closing a tab mid-render must not leave an
 * interval running on the server).
 */
import { prisma } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { errorResponse } from '@/lib/api';
import { errors } from '@/lib/errors';
import { jobSelect, toJobDto } from '@/services/job-dto';
import { JobStatus } from '@prisma/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 3600;

const POLL_MS = 1000;
const HEARTBEAT_MS = 20_000;
/** Give up after an hour so a forgotten tab cannot hold a connection forever. */
const MAX_STREAM_MS = 60 * 60 * 1000;

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await context.params;

    const owned = await prisma.job.findFirst({
      where: { id, project: { userId: user.id } },
      select: { id: true },
    });
    if (!owned) throw errors.notFound('Job');

    const encoder = new TextEncoder();
    let timer: ReturnType<typeof setInterval> | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let deadline: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    let lastPayload = '';

    const stream = new ReadableStream({
      async start(controller) {
        const cleanup = () => {
          if (closed) return;
          closed = true;
          if (timer) clearInterval(timer);
          if (heartbeat) clearInterval(heartbeat);
          if (deadline) clearTimeout(deadline);
          try {
            controller.close();
          } catch {
            // Already closed by the client.
          }
        };

        const send = (event: string, data: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch {
            cleanup();
          }
        };

        const tick = async () => {
          if (closed) return;
          try {
            const job = await prisma.job.findUnique({ where: { id }, select: jobSelect });
            if (!job) {
              send('error', { message: 'Job no longer exists.' });
              cleanup();
              return;
            }

            const dto = toJobDto(job);
            // Only push when something changed — an idle job costs nothing.
            const payload = JSON.stringify({
              status: dto.status,
              stage: dto.stage,
              progress: dto.progress,
              error: dto.errorMessage,
              steps: dto.steps.map((s) => `${s.key}:${s.status}:${s.progress.toFixed(2)}`),
              logCount: dto.logs.length,
            });

            if (payload !== lastPayload) {
              lastPayload = payload;
              send('job', dto);
            }

            if (
              dto.status === JobStatus.COMPLETED ||
              dto.status === JobStatus.FAILED ||
              dto.status === JobStatus.CANCELLED
            ) {
              send('done', { status: dto.status });
              cleanup();
            }
          } catch (err) {
            send('error', { message: (err as Error).message });
            cleanup();
          }
        };

        // Client disconnect (tab closed, navigation) must stop the polling.
        req.signal.addEventListener('abort', cleanup, { once: true });

        await tick();
        // The job may have finished, or the tab gone, during that first read.
        if (closed) return;
        timer = setInterval(() => void tick(), POLL_MS);
        heartbeat = setInterval(() => send('ping', { t: Date.now() }), HEARTBEAT_MS);
        deadline = setTimeout(cleanup, MAX_STREAM_MS);
      },
      cancel() {
        closed = true;
        if (timer) clearInterval(timer);
        if (heartbeat) clearInterval(heartbeat);
        if (deadline) clearTimeout(deadline);
      },
    });

    return new Response(stream, {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        // Nginx buffers SSE by default, which would defeat the whole point.
        'x-accel-buffering': 'no',
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
