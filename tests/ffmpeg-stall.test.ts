/** An ffmpeg that stops making progress is stopped, and reported as a failure, not waited on forever. */
import { afterEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { chmodSync } from 'node:fs';
import { resetEnvCache } from '@/lib/env';
import { runFfmpeg } from '@/video/ffmpeg';
import { CommandCancelledError, CommandError } from '@/video/process';

const STUB = path.resolve(__dirname, 'stubs/fake-ffmpeg-hang.mjs');

afterEach(() => {
  delete process.env.FFMPEG_PATH;
  resetEnvCache();
});

describe.skipIf(process.platform === 'win32')('ffmpeg stall watchdog', () => {
  it('gives up on a silent ffmpeg with a CommandError, which callers treat as a hardware failure', async () => {
    chmodSync(STUB, 0o755);
    process.env.FFMPEG_PATH = STUB;
    resetEnvCache();
    const started = Date.now();
    const err = await runFfmpeg(['-i', 'x.mp4', 'out.mp4'], { stallMs: 500 }).catch((e) => e);
    expect(err).toBeInstanceOf(CommandError);
    expect(err).not.toBeInstanceOf(CommandCancelledError);
    expect(err.message).toMatch(/stopped making progress/);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('still reports a cancel as a cancel', async () => {
    chmodSync(STUB, 0o755);
    process.env.FFMPEG_PATH = STUB;
    resetEnvCache();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    const err = await runFfmpeg(['-i', 'x.mp4', 'out.mp4'], { stallMs: 60_000, signal: controller.signal }).catch((e) => e);
    expect(err).not.toBeInstanceOf(CommandError);
  }, 15_000);
});
