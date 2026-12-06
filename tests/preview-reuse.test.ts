import { describe, expect, it } from 'vitest';
import { playsInBrowser } from '@/services/video';

const youtube = {
  storageKey: 'videos/u/p/source.mp4',
  videoCodec: 'h264',
  audioCodec: 'aac',
  width: 1920,
  height: 1080,
};

describe('playsInBrowser', () => {
  it('reuses an H.264/AAC MP4 up to 1080p as its own preview', () => {
    expect(playsInBrowser(youtube)).toBe(true);
    expect(playsInBrowser({ ...youtube, width: 1080, height: 1920 })).toBe(true);
    expect(playsInBrowser({ ...youtube, audioCodec: null })).toBe(true);
  });

  it('re-encodes anything the browser may not play smoothly', () => {
    expect(playsInBrowser({ ...youtube, videoCodec: 'hevc' })).toBe(false);
    expect(playsInBrowser({ ...youtube, audioCodec: 'opus' })).toBe(false);
    expect(playsInBrowser({ ...youtube, storageKey: 'videos/u/p/source.mkv' })).toBe(false);
    expect(playsInBrowser({ ...youtube, width: 3840, height: 2160 })).toBe(false);
    expect(playsInBrowser({ ...youtube, storageKey: null })).toBe(false);
  });
});
