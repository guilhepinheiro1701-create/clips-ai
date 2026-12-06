import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { renderCaptionLayer } from '@/video/render';
import { hasFfmpeg, probeMedia } from '@/video/ffmpeg';
import { getPresetConfig } from '@/lib/captions/presets';

describe.runIf(await hasFfmpeg())('caption layer for an editor', () => {
  it('renders captions alone on a transparent 9:16 frame', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'cf-caplayer-'));
    try {
      const out = path.join(dir, 'captions.mov');
      await renderCaptionLayer({
        cues: [{ start: 0, end: 1.5, text: 'hello there' }],
        style: getPresetConfig('viral'),
        aspectRatio: '9:16',
        durationSec: 2,
        fps: 30,
        outputPath: out,
      });
      const probe = await probeMedia(out);
      expect(probe.width).toBe(1080);
      expect(probe.height).toBe(1920);
      expect(probe.durationSec).toBeGreaterThan(1.8);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
