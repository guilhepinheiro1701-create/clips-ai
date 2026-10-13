import { describe, expect, it } from 'vitest';
import { buildTimeline, estimateChatLag, robustZ, smooth } from '@/vod/timeline';
import { findShortsMoments, momentWindow, sampleChat } from '@/vod/moments';
import { classifyMessage, messageGist, withoutBots } from '@/vod/reactions';
import type { ChatMessage } from '@/vod/types';

/** Deterministic PRNG so the synthetic stream is the same every run. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const NEUTRAL = ['hi chat', 'what game is this', 'nice', 'lol', 'how long is the stream', 'monkaS', 'first time here',
  'what rank are you', 'gg', 'that skin is clean', 'when is the next stream', 'pog', 'hello from brazil', 'true'];
const FUNNY = ['KEKW', 'OMEGALUL', 'KEKW KEKW KEKW', 'LMAOOO', 'ICANT', 'he really did that KEKW', 'CLIP IT', 'KKKKKKKK'];

/**
 * Two hours of a stream: chat that drifts from 2 to 6 messages a second over
 * the evening, a voice around -30 dB, and four real moments where the
 * streamer shouts and, eight seconds later, chat floods with laughter.
 */
function syntheticStream(opts: { lag: number; events: number[]; seed?: number }) {
  const rand = rng(opts.seed ?? 7);
  const duration = 7200;
  const messages: ChatMessage[] = [];
  for (let t = 0; t < duration; t++) {
    const rate = 2 + (4 * t) / duration;
    const count = Math.floor(rate + rand() * 2 - 0.5);
    for (let k = 0; k < count; k++) {
      messages.push({ t: t + rand(), user: `u${Math.floor(rand() * 3000)}`, text: NEUTRAL[Math.floor(rand() * NEUTRAL.length)] });
    }
  }
  for (const e of opts.events) {
    for (let t = e + opts.lag; t < e + opts.lag + 14; t++) {
      for (let k = 0; k < 18; k++) {
        messages.push({ t: t + rand(), user: `v${Math.floor(rand() * 5000)}`, text: FUNNY[Math.floor(rand() * FUNNY.length)] });
      }
    }
  }
  // One viewer spamming the same line 60 times: volume, but not a crowd.
  for (let k = 0; k < 60; k++) messages.push({ t: 2200 + k * 0.2, user: 'spammer', text: 'KEKW' });
  // A bot announcing every few minutes.
  for (let t = 300; t < duration; t += 400) messages.push({ t, user: 'Nightbot', text: 'Follow on twitter! KEKW' });
  messages.sort((a, b) => a.t - b.t);

  const loudness: number[] = [];
  for (let t = 0; t < duration; t++) {
    let db = -30 + (rand() - 0.5) * 4;
    // The voice also wanders a little — the kind of thing a fixed threshold trips on.
    if ((t % 900) < 60) db += 3;
    for (const e of opts.events) if (t >= e - 1 && t <= e + 3) db += 11;
    loudness.push(db);
  }
  return { duration, messages, loudness };
}

describe('chat reactions', () => {
  it('reads laughter, hype and clip requests in three languages', () => {
    expect([...classifyMessage('KEKW KEKW')]).toContain('laugh');
    expect([...classifyMessage('KKKKKKKKK')]).toContain('laugh');
    expect([...classifyMessage('jajajaja')]).toContain('laugh');
    expect([...classifyMessage('LOOOOOL')]).toContain('laugh');
    expect([...classifyMessage('CLIPA ISSO')]).toContain('clip');
    expect([...classifyMessage('someone clip that')]).toContain('clip');
    expect([...classifyMessage('POGGERS')]).toContain('hype');
    expect([...classifyMessage('WWWWWW')]).toContain('hype');
    expect([...classifyMessage('😂😂')]).toContain('laugh');
    expect([...classifyMessage('???')]).toContain('question');
  });

  it('does not read ordinary sentences as reactions', () => {
    expect(classifyMessage('what time does the stream end today').size).toBe(0);
    expect(classifyMessage('que horas vai acabar a live hoje').size).toBe(0);
    expect(classifyMessage('hello everyone').size).toBe(0);
  });

  it('treats the same emote typed different ways as one gist', () => {
    expect(messageGist('KEKW KEKW KEKW')).toBe(messageGist('kekww kekw'));
  });

  it('drops bots', () => {
    expect(withoutBots([{ user: 'Nightbot' }, { user: 'viewer' }])).toEqual([{ user: 'viewer' }]);
  });
});

describe('timeline statistics', () => {
  it('scores a burst against the local normal, not the global one', () => {
    // The level doubles half way; a burst in the busy half must not be
    // drowned by it, nor the busy half itself read as one long moment.
    const series = Array.from({ length: 4000 }, (_, i) => (i < 2000 ? 2 : 6) + ((i * 7) % 3) * 0.3);
    series[3000] = 30;
    const z = robustZ(series, 300, 0.6);
    expect(z[3000]).toBeGreaterThan(10);
    expect(Math.abs(z[3500])).toBeLessThan(2);
    expect(Math.abs(z[1000])).toBeLessThan(2);
  });

  it('smooths with a centred window', () => {
    expect(smooth([0, 0, 3, 0, 0], 1)).toEqual([0, 1, 1, 1, 0]);
  });
});

describe('stream moments (Shorts)', () => {
  const events = [1500, 3000, 4500, 6000];

  it('measures the chat delay from the stream itself', () => {
    const s = syntheticStream({ lag: 11, events });
    const tl = buildTimeline({ durationSec: s.duration, messages: withoutBots(s.messages), loudness: s.loudness, visual: null });
    const chatZ = robustZ(smooth(tl.chat!, 2), 300, 1);
    const audioZ = robustZ(smooth(tl.loudness!, 1), 300, 2.5);
    const lag = estimateChatLag(audioZ, chatZ);
    expect(lag.measured).toBe(true);
    expect(Math.abs(lag.lagSec - 11)).toBeLessThanOrEqual(2);
  });

  it('finds every real moment, at the moment rather than at the chat spike', () => {
    const s = syntheticStream({ lag: 8, events });
    const tl = buildTimeline({ durationSec: s.duration, messages: withoutBots(s.messages), loudness: s.loudness, visual: null });
    const { moments } = findShortsMoments(tl, {
      minSec: 20, maxSec: 60, target: 4, lagSec: 8, chapters: [], messages: s.messages,
    });
    const top = moments.slice(0, 4).map((m) => m.peak).sort((a, b) => a - b);
    expect(top).toHaveLength(4);
    top.forEach((peak, i) => expect(Math.abs(peak - events[i])).toBeLessThanOrEqual(4));

    for (const m of moments.slice(0, 4)) {
      // The clip holds the setup before the moment and the reaction after.
      expect(m.start).toBeLessThan(m.peak - 8);
      expect(m.end).toBeGreaterThan(m.peak + 4);
      expect(m.end - m.start).toBeGreaterThanOrEqual(20);
      expect(m.end - m.start).toBeLessThanOrEqual(60);
      expect(m.signals.dominant).toBe('laugh');
      expect(m.chatSample.length).toBeGreaterThan(0);
    }
  });

  it('does not make a clip out of one person spamming', () => {
    const s = syntheticStream({ lag: 8, events });
    const tl = buildTimeline({ durationSec: s.duration, messages: withoutBots(s.messages), loudness: s.loudness, visual: null });
    const { moments } = findShortsMoments(tl, {
      minSec: 20, maxSec: 60, target: 4, lagSec: 8, chapters: [], messages: s.messages,
    });
    const strongest = moments.slice(0, 4);
    expect(strongest.some((m) => Math.abs(m.peak - 2200) < 30)).toBe(false);
  });

  it('still finds the moments from the audio alone when there is no chat', () => {
    const s = syntheticStream({ lag: 8, events });
    const tl = buildTimeline({ durationSec: s.duration, messages: null, loudness: s.loudness, visual: null });
    const { moments, curve } = findShortsMoments(tl, {
      minSec: 20, maxSec: 60, target: 4, lagSec: 8, chapters: [], messages: null,
    });
    expect(curve.sources).toMatchObject({ chat: false, audio: true });
    const top = moments.slice(0, 4).map((m) => m.peak).sort((a, b) => a - b);
    top.forEach((peak, i) => expect(Math.abs(peak - events[i])).toBeLessThanOrEqual(4));
  });

  it('keeps a window inside the bounds and the VOD', () => {
    const hype = new Array(200).fill(0);
    for (let i = 0; i < 200; i++) hype[i] = 5;
    const w = momentWindow(hype, 5, 1, { minSec: 20, maxSec: 45 }, 200);
    expect(w.start).toBeGreaterThanOrEqual(0);
    expect(w.end - w.start).toBeLessThanOrEqual(45.001);
  });

  it('samples what chat said, repeated reactions first', () => {
    const msgs: ChatMessage[] = [
      ...Array.from({ length: 6 }, (_, i) => ({ t: 101 + i * 0.1, user: `a${i}`, text: 'KEKW' })),
      { t: 102, user: 'b', text: 'he jumped off the map for the third time' },
      { t: 103, user: 'nightbot', text: 'follow the channel on all the socials please' },
    ];
    const sample = sampleChat(msgs, 100);
    expect(sample[0]).toMatch(/KEKW \(×6\)/);
    expect(sample).toContain('he jumped off the map for the third time');
    expect(sample.join(' ')).not.toMatch(/socials/);
  });
});
