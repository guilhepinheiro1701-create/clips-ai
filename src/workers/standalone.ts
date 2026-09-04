/**
 * Standalone worker entry point (`npm run worker`).
 *
 * Use this when WORKER_MODE=external — typically in production, where the web
 * tier and the ffmpeg tier scale independently.
 */
import 'dotenv/config';
import { prisma } from '@/lib/db';
import { recoverStaleJobs, startWorker } from './runner';

async function main() {
  await recoverStaleJobs();
  const worker = startWorker();

  const shutdown = async (signal: string) => {
    console.log(`\n[worker] ${signal} received, finishing in-flight work…`);
    await worker.stop();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[worker] fatal', err);
  process.exit(1);
});
