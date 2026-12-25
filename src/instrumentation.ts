/**
 * Next.js server bootstrap.
 *
 * Runs once per server process. Starts the inline worker (so `npm run dev` is
 * genuinely all you need) and recovers any job left RUNNING by a previous
 * process — without that, a crash mid-render leaves a clip stuck on
 * "Rendering…" forever.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  const { env } = await import('@/lib/env');

  // Install the shipped caption presets so a fresh database is usable at once.
  try {
    const { ensureSystemCaptionStyles } = await import('@/services/onboarding');
    await ensureSystemCaptionStyles();
  } catch (err) {
    console.warn('[startup] could not seed caption presets:', (err as Error).message);
  }

  // 1.22.0: the default length became the one winning clips have. Once, so choosing 30-60 again afterwards sticks.
  try {
    const { prisma } = await import('@/lib/db');
    const key = 'defaultDuration:15-45';
    if (!(await prisma.appSetting.findUnique({ where: { key } }))) {
      await prisma.$transaction([
        prisma.userSettings.updateMany({ where: { defaultDuration: '30-60' }, data: { defaultDuration: '15-45' } }),
        prisma.appSetting.create({ data: { key, value: new Date().toISOString() } }),
      ]);
    }
  } catch (err) {
    console.warn('[startup] could not set the new default length:', (err as Error).message);
  }

  // The music that comes with ClipForge: downloaded once, in the background.
  if (env.WORKER_MODE !== 'off') {
    void import('@/services/music-library').then((m) => m.installCatalog()).catch((err: Error) => console.warn('[startup] could not fill the music library:', err.message));
  }

  // Clips re-cut before 1.26.0 still carry another moment's words. In the background: it reads every transcript once.
  if (env.WORKER_MODE !== 'off') {
    void import('@/services/clip-words').then((m) => m.refreshAllWords()).catch((err: Error) => console.warn('[startup] could not refresh the words of old clips:', err.message));
  }

  // Scheduled social posts, and posts a platform is still processing. Not
  // tied to WORKER_MODE: posting is network work, and it lives in the web tier.
  if (env.WORKER_MODE !== 'off') {
    try {
      const { startSocialTicker } = await import('@/social/service');
      startSocialTicker();
      const { startProgressTicker } = await import('@/social/progress');
      startProgressTicker();
      const { startAutopostTicker } = await import('@/social/autopost');
      startAutopostTicker();
    } catch (err) {
      console.warn('[startup] social posting ticker failed to start:', (err as Error).message);
    }
    // Viewx championships: campaigns, leaderboards and the owner's account.
    try {
      const { startViewxTicker } = await import('@/viewx/service');
      startViewxTicker();
    } catch (err) {
      console.warn('[startup] Viewx sync ticker failed to start:', (err as Error).message);
    }
    // Competitors' channels, and the alert when one of their videos takes off.
    try {
      const { startRivalsTicker } = await import('@/rivals/service');
      startRivalsTicker();
    } catch (err) {
      console.warn('[startup] competitors ticker failed to start:', (err as Error).message);
    }
  }

  try {
    const { recoverStaleJobs, startWorker } = await import('@/workers/runner');
    await recoverStaleJobs();

    if (env.WORKER_MODE === 'inline') {
      const worker = startWorker();
      // Learning examples a restart left half-analysed (services/learning.ts).
      void import('@/services/learning').then((m) => m.resumeLearning()).catch(() => {});

      const shutdown = async () => {
        await worker.stop();
      };
      process.once('SIGTERM', () => void shutdown());
      process.once('SIGINT', () => void shutdown());
    } else if (env.WORKER_MODE === 'external') {
      console.log('[startup] WORKER_MODE=external — run `npm run worker` in a separate process.');
    }
  } catch (err) {
    // The web tier must still serve pages even if the queue cannot start.
    console.error('[startup] worker failed to start:', (err as Error).message);
  }
}
