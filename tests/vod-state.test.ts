import { describe, expect, it } from 'vitest';
import { readVodState } from '@/vod/state';
import type { VodState } from '@/vod/types';

const full: VodState = {
  info: { platform: 'twitch', id: '1', url: 'https://www.twitch.tv/videos/1', title: 't', channel: null, channelId: null, durationSec: 100, startedAt: null, thumbnailUrl: null, chapters: [], categories: [] },
  mode: 'long',
  chat: null,
  lagSec: 4,
  lagMeasured: true,
  chart: null,
  moments: [],
  sections: [],
  viewerClips: [{ start: 1, end: 2, title: 'x', views: 3 } as never],
  quality: { selector: 'best', height: 1080 },
  watch: { stepSec: 5, frames: [{ t: 0, interest: 0.5, tag: 'x', kind: null }] },
  activities: [{ start: 0, end: 100, kind: 'game', name: 'Ranked', source: 'ai' }],
};

describe('readVodState', () => {
  // Every step of the worker reads the state, changes it and writes it back: a field left out here is lost for good.
  it('gives back everything that was stored', () => {
    expect(readVodState(JSON.parse(JSON.stringify(full)))).toEqual(full);
  });
  it('reads states stored before the newer fields existed', () => {
    const { viewerClips: _v, quality: _q, watch: _w, activities: _a, ...old } = full;
    expect(readVodState(old)).toEqual(old);
    expect(readVodState({ info: full.info })).toBeNull();
    expect(readVodState(null)).toBeNull();
  });
});
