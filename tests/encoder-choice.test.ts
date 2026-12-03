/** The encoder choice: a card that fails once is tried again later, not never. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ffmpeg = vi.hoisted(() => ({ nvencWorks: false, calls: 0 }));
vi.mock('@/video/process', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/video/process')>();
  return {
    ...real,
    runCommand: vi.fn(async (_cmd: string, args: string[]) => {
      ffmpeg.calls++;
      if (args.includes('h264_nvenc') && ffmpeg.nvencWorks) return { stdout: '', stderr: '' };
      throw new real.CommandError('ffmpeg exited with code 1', 'ffmpeg', 1, 'OpenEncodeSessionEx failed: out of memory (10)');
    }),
  };
});

import { resetEnvCache } from '@/lib/env';
import { markHardwareFailed, pickEncoder, resetEncoderChoice } from '@/video/encoder';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  process.env.RENDER_ENCODER = 'nvenc';
  resetEnvCache();
  resetEncoderChoice();
  ffmpeg.nvencWorks = false;
  ffmpeg.calls = 0;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete process.env.RENDER_ENCODER;
  resetEnvCache();
});

describe('choosing the video encoder', () => {
  it('looks at the card again 10 minutes after a failed probe', async () => {
    expect(await pickEncoder()).toBe('libx264');
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/h264_nvenc is not usable here: .*out of memory/));

    ffmpeg.nvencWorks = true;
    expect(await pickEncoder()).toBe('libx264');
    vi.setSystemTime(Date.now() + 11 * 60 * 1000);
    expect(await pickEncoder()).toBe('h264_nvenc');
  });

  it('keeps a working card without probing again', async () => {
    ffmpeg.nvencWorks = true;
    expect(await pickEncoder()).toBe('h264_nvenc');
    const calls = ffmpeg.calls;
    vi.setSystemTime(Date.now() + 60 * 60 * 1000);
    expect(await pickEncoder()).toBe('h264_nvenc');
    expect(ffmpeg.calls).toBe(calls);
  });

  it('goes back to the card a while after a real encode failed on it', async () => {
    ffmpeg.nvencWorks = true;
    expect(await pickEncoder()).toBe('h264_nvenc');
    markHardwareFailed();
    expect(await pickEncoder()).toBe('libx264');
    vi.setSystemTime(Date.now() + 11 * 60 * 1000);
    expect(await pickEncoder()).toBe('h264_nvenc');
  });
});
