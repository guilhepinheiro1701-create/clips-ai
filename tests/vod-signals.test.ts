/**
 * The signals added to the stream algorithm beyond chat volume and loudness:
 * chat noise (alerts, raids, commands) held apart, typed excitement, sudden
 * shouts, the picture changing, viewer-made clips, and the streamer's own
 * words around a moment.
 */
import { describe, expect, it } from 'vitest';
import { buildTimeline } from '@/vod/timeline';
import { findShortsMoments, hypeCurve, sustainAfter } from '@/vod/moments';
import { classifyMessage, isExcitedMessage, isNoiseMessage } from '@/vod/reactions';
import { streamerCallStrength } from '@/vod/analyze';
import { fetchViewerClips, offsetFromCreation } from '@/vod/clips';
import type { ChatMessage, VodInfo } from '@/vod/types';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** An hour of ordinary chat and voice, with hooks to add things to it. */
function baseStream(seed = 1) {
  const rand = rng(seed);
  const duration = 3600;
  const messages: ChatMessage[] = [];
  for (let t = 0; t < duration; t++) {
    const k = 2 + Math.floor(rand() * 2);
    for (let i = 0; i < k; i++) messages.push({ t: t + rand(), user: `u${Math.floor(rand() * 800)}`, text: ['ok', 'nice', 'gg', 'true', 'what rank'][Math.floor(rand() * 5)] });
  }
  const loudness = Array.from({ length: duration }, () => -30 + (rand() - 0.5) * 3);
  return { duration, messages, loudness, rand };
}

const opts = { minSec: 20, maxSec: 60, target: 4, lagSec: 8, chapters: [] };

describe('chat noise and excitement', () => {
  it('tells channel noise from reactions', () => {
    for (const t of ['!enter', 'Cheer100 Cheer100', 'thanks for the sub!', 'gifted 5 subs', 'xqcRaid xqcRaid xqcRaid', 'valeu pelo sub', '!drop', 'SORTEIO']) {
      expect(isNoiseMessage(t), t).toBe(true);
    }
    for (const t of ['KEKW', 'he really did that', 'W', 'CLIP IT']) expect(isNoiseMessage(t), t).toBe(false);
  });

  it('reads shouting in text', () => {
    expect(isExcitedMessage('WHAT WAS THAT')).toBe(true);
    expect(isExcitedMessage('no way!!!')).toBe(true);
    expect(isExcitedMessage('what was that')).toBe(false);
    expect(isExcitedMessage('OK')).toBe(false);
  });

  it('does not mistake a donation train for a moment', () => {
    const s = baseStream(3);
    // Two minutes of sub and bits thank-yous from hundreds of people…
    for (let t = 1200; t < 1320; t++) {
      for (let i = 0; i < 20; i++) s.messages.push({ t: t + s.rand(), user: `g${Math.floor(s.rand() * 3000)}`, text: ['thanks for the sub!', 'Cheer100', 'gifted 5 subs', 'xqcRaid xqcRaid'][i % 4] });
    }
    // …and one real moment.
    for (let t = 2408; t < 2420; t++) {
      for (let i = 0; i < 14; i++) s.messages.push({ t: t + s.rand(), user: `v${Math.floor(s.rand() * 3000)}`, text: 'OMEGALUL' });
    }
    s.messages.sort((a, b) => a.t - b.t);
    const tl = buildTimeline({ durationSec: s.duration, messages: s.messages, loudness: s.loudness, visual: null });
    expect(tl.noise!.slice(1200, 1320).reduce((a, b) => a + b, 0)).toBeGreaterThan(2000);
    const { moments } = findShortsMoments(tl, { ...opts, messages: s.messages });
    // Anchored where the reaction rises, not in the middle of it.
    expect(Math.abs(moments[0].peak - 2400)).toBeLessThanOrEqual(4);
    expect(moments.some((m) => m.peak > 1180 && m.peak < 1330)).toBe(false);
  });
});

describe('sudden shouts and the picture', () => {
  it('scores a shout out of a quiet patch higher than the same level when it is already loud', () => {
    const s = baseStream(5);
    // A quiet minute, then a shout to -22 dB.
    for (let t = 1000; t < 1060; t++) s.loudness[t] = -42;
    for (let t = 1060; t < 1063; t++) s.loudness[t] = -22;
    // A loud stretch that stays loud: same level, no onset.
    for (let t = 2000; t < 2120; t++) s.loudness[t] = -22;
    const tl = buildTimeline({ durationSec: s.duration, messages: null, loudness: s.loudness, visual: null });
    const curve = hypeCurve(tl, 8);
    expect(curve.onsetZ![1061]).toBeGreaterThan(3);
    expect(curve.onsetZ![2100]).toBeLessThan(1);
  });

  it('counts the picture changing, at keyframe resolution', () => {
    const s = baseStream(7);
    const frames = Array.from({ length: s.duration / 2 }, (_, i) =>
      Uint8Array.from({ length: 144 }, (_, k) => (i >= 900 && i <= 903 ? (k * 37 + i * 91) % 256 : 100 + (k % 3))),
    );
    const tl = buildTimeline({ durationSec: s.duration, messages: null, loudness: s.loudness, visual: { stepSec: 2, frames } });
    const curve = hypeCurve(tl, 8);
    expect(curve.motionZ![1803]).toBeGreaterThan(3);
    expect(curve.sources.motion).toBe(true);
  });
});

describe('viewer clips', () => {
  it('makes a moment of what viewers clipped, even with a slow chat', () => {
    const s = baseStream(9);
    const viewerClips = [
      { start: 1500, end: 1530, views: 4200, title: 'he actually hit that', exact: true },
      { start: 1505, end: 1535, views: 300, title: 'insane shot', exact: false },
    ];
    const tl = buildTimeline({ durationSec: s.duration, messages: s.messages, loudness: s.loudness, visual: null, viewerClips });
    const { moments } = findShortsMoments(tl, { ...opts, messages: s.messages, viewerClips });
    const hit = moments.find((m) => m.peak >= 1500 && m.peak <= 1535);
    expect(hit).toBeTruthy();
    expect(hit!.signals.viewerClips).toBe(2);
    expect(hit!.signals.viewerClipViews).toBe(4500);
    expect(hit!.viewerClipTitle).toBe('he actually hit that');
  });

  it('places a clip from when it was made when the platform gives no offset', () => {
    // Made 600 s into the broadcast, 30 s long: it covers 570–600.
    expect(offsetFromCreation('2026-05-01T20:00:00Z', '2026-05-01T20:10:00Z', 30)).toBe(570);
    expect(offsetFromCreation(null, '2026-05-01T20:10:00Z', 30)).toBeNull();
  });

  const info: VodInfo = {
    platform: 'twitch', id: '555', url: 'https://www.twitch.tv/videos/555', title: 't', channel: 'Streamer', channelSlug: 'streamer',
    channelId: null, durationSec: 7200, startedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(), thumbnailUrl: null, chapters: [], categories: [],
  };

  it('keeps only this broadcast’s clips from the channel’s list (Twitch)', async () => {
    const bodies: Array<{ variables: { period: string } }> = [];
    const fake = (async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ data: { user: { clips: {
        edges: [
          { cursor: 'a', node: { title: 'clutch', viewCount: 900, durationSeconds: 28, createdAt: info.startedAt, videoOffsetSeconds: 3120, video: { id: '555' } } },
          { cursor: 'b', node: { title: 'other stream', viewCount: 5000, durationSeconds: 30, createdAt: info.startedAt, videoOffsetSeconds: 100, video: { id: '999' } } },
        ],
        pageInfo: { hasNextPage: false },
      } } } }));
    }) as unknown as typeof fetch;
    const result = await fetchViewerClips(info, { fetchImpl: fake });
    expect(result.clips).toEqual([{ start: 3120, end: 3148, views: 900, title: 'clutch', exact: true }]);
    expect(bodies[0].variables.period).toBe('LAST_WEEK');
  });

  it('says so when Twitch refuses the query', async () => {
    const fake = (async () => new Response(JSON.stringify({ errors: [{ message: 'Query not allowed' }] }))) as unknown as typeof fetch;
    await expect(fetchViewerClips(info, { fetchImpl: fake })).rejects.toThrow(/refused the clips query/);
  });

  it('reads Kick’s clip list newest first and stops before the broadcast', async () => {
    const started = Date.parse('2026-05-01T20:00:00Z');
    const kickInfo: VodInfo = { ...info, platform: 'kick', id: 'uuid', channelSlug: 'xqc', startedAt: new Date(started).toISOString() };
    const pages: string[] = [];
    const getter = {
      label: 'stub',
      get: async (url: string) => {
        pages.push(url);
        return {
          status: 200,
          body: JSON.stringify({
            clips: [
              { title: 'after the stream', duration: 30, views: 10, created_at: new Date(started + 20_000_000).toISOString() },
              { title: 'big play', duration: 40, views: 77, created_at: new Date(started + 1_000_000).toISOString() },
              { title: 'last week', duration: 30, views: 5, created_at: new Date(started - 600_000_000).toISOString() },
            ],
            nextCursor: 'more',
          }),
        };
      },
    };
    const result = await fetchViewerClips(kickInfo, { kickGetters: [getter] });
    expect(result.clips).toEqual([{ start: 960, end: 1000, views: 77, title: 'big play', exact: false }]);
    expect(pages).toHaveLength(1);
  });
});

describe('the streamer’s own words', () => {
  it('hears the streamer calling a moment, in three languages', () => {
    expect(streamerCallStrength('oh my god chat did you see that')).toBe(1);
    expect(streamerCallStrength('clipa isso aí agora')).toBeGreaterThan(0);
    expect(streamerCallStrength('no puede ser, qué fue eso')).toBeGreaterThan(0);
    expect(streamerCallStrength('so we rotate to B and plant')).toBe(0);
  });
});

describe('scoring a stream clip with the new signals', async () => {
  const { streamScore } = await import('@/vod/analyze');
  const { scoreCandidate } = await import('@/ai/scoring');
  const { momentReasons } = await import('@/vod/dto');
  const transcript = scoreCandidate({ text: 'okay', segments: [], start: 0, end: 30, videoDurationSec: 60 });
  const base = {
    id: 'm1', peak: 100, start: 80, end: 110, strength: 0.5, chapter: null, chatSample: [],
    signals: { chatZ: 1, reactionZ: 1, audioZ: 0.5, clipRequests: 0, consensus: 0.1, dominant: null },
  };

  it('raises a moment viewers clipped, and lowers one that was mostly alerts', () => {
    const plain = streamScore(base, transcript, null, 'shorts').total;
    const clipped = streamScore({ ...base, signals: { ...base.signals, viewerClips: 3, viewerClipViews: 5000 } }, transcript, null, 'shorts');
    const alerts = streamScore({ ...base, signals: { ...base.signals, noiseShare: 0.7 } }, transcript, null, 'shorts').total;
    expect(clipped.total).toBeGreaterThan(plain + 5);
    expect(clipped.highlights[0]).toBe('Clipped by 3 viewers');
    expect(clipped.factors.viewerClips).toBeGreaterThan(0.9);
    expect(alerts).toBeLessThan(plain);
  });

  it('counts the streamer calling it', () => {
    const called = streamScore(base, transcript, null, 'shorts', 1);
    expect(called.total).toBeGreaterThan(streamScore(base, transcript, null, 'shorts').total);
    expect(called.highlights).toContain('Streamer called it');
  });

  it('explains a moment in plain words, strongest first', () => {
    expect(
      momentReasons({ ...base, signals: { ...base.signals, chatZ: 6, dominant: 'laugh', reactionZ: 5, clipRequests: 4, viewerClips: 2 } }),
    ).toEqual(['clipped by 2 viewers', '4 "clip it"', 'chat exploded', 'chat laughing']);
  });
});

describe('more of what chat says', () => {
  it('reads wholesome and rage reactions in several languages', () => {
    expect(classifyMessage('awww <3')).toContain('wholesome');
    expect(classifyMessage('que fofo ❤️')).toContain('wholesome');
    expect(classifyMessage('MALDING')).toContain('rage');
    expect(classifyMessage('ele surtou kkkk')).toContain('rage');
    // Ordinary words stay ordinary inside a sentence.
    expect(classifyMessage('i would love to know what game this is')).not.toContain('wholesome');
  });
});

describe('how long the reaction lasted', () => {
  it('measures the time above the floor after the top, bridging short dips', () => {
    const hype = new Array(200).fill(0);
    for (let i = 50; i < 80; i++) hype[i] = 3;
    hype[60] = 0; // a 1-bin dip
    expect(sustainAfter(hype, 50, 1.5, 1)).toBe(29);
    const blip = new Array(200).fill(0);
    blip[50] = 5;
    expect(sustainAfter(blip, 50, 1.5, 1)).toBe(0);
  });
});
