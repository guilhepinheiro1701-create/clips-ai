/**
 * The stream algorithm's second half: moments placed in the joined file,
 * fitted to speech, judged by the AI (a stand-in Ollama here) and scored.
 */
import { createServer, type Server } from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { resetEnvCache } from '@/lib/env';
import { analyzeStream, snapToSpeech, streamNiche } from '@/vod/analyze';
import { judgeUserPrompt, parseVerdict, type MomentBrief } from '@/ai/stream-judge';
import { newVodState } from '@/vod/state';
import { DEFAULT_PROCESSING_OPTIONS, type TranscriptSegmentData } from '@/types';
import type { VodMoment, VodState } from '@/vod/types';

function moment(id: string, peak: number, start: number, end: number, extra: Partial<VodMoment['signals']> = {}): VodMoment {
  return {
    id, peak, start, end, strength: 0.8,
    signals: { chatZ: 5, reactionZ: 4, audioZ: 3, clipRequests: 2, consensus: 0.4, dominant: 'laugh', ...extra },
    chapter: 'VALORANT',
    chatSample: ['KEKW (×40)', 'he fell off the map again'],
  };
}

/**
 * Two downloaded sections of a broadcast: VOD 1000–1150 s and 5000–5150 s,
 * joined as 0–150 s and 150–300 s. A sentence every 5 s; the funny line sits
 * at each moment's peak.
 */
function vodFixture(): { state: VodState; segments: TranscriptSegmentData[] } {
  const state = newVodState(
    {
      platform: 'twitch', id: '123', url: 'https://www.twitch.tv/videos/123', title: 'ranked grind', channel: 'streamer',
      channelId: null, durationSec: 8000, startedAt: null, thumbnailUrl: null,
      chapters: [{ start: 0, end: 8000, title: 'VALORANT' }], categories: [],
    },
    'shorts',
  );
  state.moments = [moment('m1', 1080, 1050, 1095), moment('m2', 5080, 5050, 5095, { dominant: 'hype' }), moment('m3', 7000, 6970, 7010)];
  state.sections = [
    { start: 0, end: 150, vodStart: 1000, momentIds: ['m1'] },
    { start: 150, end: 300, vodStart: 5000, momentIds: ['m2'] },
  ];
  const segments: TranscriptSegmentData[] = [];
  for (let t = 0, i = 0; t < 300; t += 5, i++) {
    const funny = Math.abs(t - 80) < 1 || Math.abs(t - 230) < 1;
    segments.push({
      index: i, start: t + 0.2, end: t + 4.6, speaker: 'speaker_1', confidence: 0.9,
      text: funny ? 'No way, I just jumped off the map again, chat I am so bad at this game!' : `okay so we rotate here and check the corner number ${i}`,
    });
  }
  return { state, segments };
}

const opts = { ...DEFAULT_PROCESSING_OPTIONS, clipCount: '3' as const };

describe('fitting a moment to speech', () => {
  const lines = [
    { start: 10, end: 14.5 },
    { start: 15, end: 19.5 },
    { start: 20, end: 24.5 },
    { start: 25, end: 29.5 },
    { start: 30, end: 34.5 },
    { start: 35, end: 39.5 },
  ];
  it('opens on the start of the sentence instead of mid-word, and closes after the last one', () => {
    const w = snapToSpeech(16.7, 33, 28, lines, { minSec: 10, maxSec: 60, mode: 'shorts', section: { start: 0, end: 100 } });
    expect(w.start).toBe(15);
    expect(w.end).toBeCloseTo(34.75, 2);
  });

  it('never leaves its section', () => {
    const w = snapToSpeech(2, 50, 20, lines, { minSec: 10, maxSec: 60, mode: 'shorts', section: { start: 5, end: 36 } });
    expect(w.start).toBeGreaterThanOrEqual(5);
    expect(w.end).toBeLessThanOrEqual(36);
  });
});

describe('the AI judge', () => {
  const brief: MomentBrief = {
    id: 'm1',
    lines: Array.from({ length: 10 }, (_, i) => ({ id: i, start: i * 5, end: i * 5 + 4, text: `line ${i}`, speaker: null, segmentIndices: [i] })),
    peakLine: 6,
    chatSample: ['KEKW (×40)'],
    dominant: 'laugh',
    clipRequests: 3,
    category: 'VALORANT',
  };

  it('shows the model the peak, the category and what chat typed', () => {
    const prompt = judgeUserPrompt(brief, { title: 'ranked', channel: 'streamer' });
    expect(prompt).toContain('►L6');
    expect(prompt).toContain('KEKW (×40)');
    expect(prompt).toContain('Category: VALORANT');
    expect(prompt).toContain('asking to clip it: 3');
  });

  it('reads a verdict, clamping overshoots and normalising the score', () => {
    const v = parseVerdict('{"keep":true,"score":82,"startLine":"L2","endLine":11,"title":"  The jump  ","reason":"r","hashtags":["valorant","#fail"]}', brief)!;
    expect(v).toMatchObject({ keep: true, startLine: 2, endLine: 9, title: 'The jump' });
    expect(v.score).toBeCloseTo(0.82);
    expect(v.hashtags).toEqual(['#valorant', '#fail']);
    expect(parseVerdict('not json', brief)).toBeNull();
    expect(parseVerdict('{"keep":true,"startLine":40,"endLine":50}', brief)).toBeNull();
  });
});

describe('stream analysis', () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const k of ['AI_PROVIDER', 'OLLAMA_MODEL', 'OLLAMA_BASE_URL']) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    resetEnvCache();
  });

  it('makes clips from the downloaded moments only, inside their sections, around their peaks', async () => {
    process.env.AI_PROVIDER = 'heuristic';
    resetEnvCache();
    const { state, segments } = vodFixture();
    const degraded: string[] = [];
    const result = await analyzeStream({
      state, segments, options: opts, minSec: 20, maxSec: 60, target: 3, transcriptionConfidence: 0.9,
      onDegraded: (r) => degraded.push(r),
    });
    // m3 was never downloaded.
    expect(result.candidates).toHaveLength(2);
    expect(result.selected).toHaveLength(2);
    const [a, b] = result.selected;
    expect(a.start).toBeGreaterThanOrEqual(0);
    expect(a.end).toBeLessThanOrEqual(150);
    expect(b.start).toBeGreaterThanOrEqual(150);
    expect(b.end).toBeLessThanOrEqual(300);
    // Peaks: VOD 1080 → 80 in the joined file, VOD 5080 → 230.
    expect(a.start).toBeLessThan(80);
    expect(a.end).toBeGreaterThan(83);
    expect(b.start).toBeLessThan(230);
    expect(b.end).toBeGreaterThan(233);
    expect(a.score.version).toBe('stream-v1');
    expect(a.score.factors.chatSurge).toBeGreaterThan(0.7);
    expect(a.score.highlights).toContain('Chat exploded');
    expect(a.origin).toBe('stream');
    expect(degraded.join(' ')).toMatch(/No AI model configured/);
  });

  it('treats a game category as gameplay, so the facecam split layout kicks in', () => {
    const { state } = vodFixture();
    expect(streamNiche(state).niche).toBe('gameplay');
    state.info.chapters = [{ start: 0, end: 8000, title: 'Just Chatting' }];
    expect(streamNiche(state).niche).toBe('podcast');
  });

  describe('with a model', () => {
    let server: Server;
    const prompts: string[] = [];
    beforeAll(async () => {
      server = createServer((req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const json = JSON.parse(body);
          const user = json.messages[1].content as string;
          prompts.push(user);
          const peak = user.split('\n').find((l) => l.startsWith('►'))!;
          const id = Number(/►L(\d+)/.exec(peak)![1]);
          // The second moment is chat cheering a raid: nothing happened on stream.
          const isRaid = user.includes('mostly hype');
          const content = JSON.stringify(
            isRaid
              ? { keep: false, score: 12, startLine: id - 2, endLine: id + 1, title: 'Raid', reason: 'Chat cheering a raid; nothing on stream.' }
              : { keep: true, score: 91, startLine: id - 3, endLine: id + 2, title: 'Pulou do mapa DE NOVO', hook: 'chat, I am so bad', reason: 'A self-own the streamer narrates.' },
          );
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ message: { content } }));
        });
      });
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    });
    afterAll(() => new Promise<void>((r) => server.close(() => r())));

    it('honours the AI: its boundaries, its title, and its "no"', async () => {
      process.env.AI_PROVIDER = 'ollama';
      process.env.OLLAMA_MODEL = 'test';
      process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      resetEnvCache();
      const { state, segments } = vodFixture();
      const result = await analyzeStream({
        state, segments, options: opts, minSec: 20, maxSec: 60, target: 2, transcriptionConfidence: 0.9,
      });
      expect(prompts.length).toBe(2);
      expect(result.stream.judged).toBe(2);
      expect(result.stream.droppedByAi).toBe(1);
      // target 2 → floor 1: the AI's "no" is honoured.
      expect(result.selected).toHaveLength(1);
      const clip = result.selected[0];
      expect(clip.title).toBe('Pulou do mapa DE NOVO');
      // Three lines before the peak line, two after: 65 → 94.6 s.
      expect(clip.start).toBeCloseTo(65.2, 1);
      expect(clip.end).toBeGreaterThan(90);
      expect(clip.score.factors.aiVerdict).toBeCloseTo(0.91);
      expect(result.rejected.some((r) => /AI judged/.test(r.reason))).toBe(true);
    });
  });
});
