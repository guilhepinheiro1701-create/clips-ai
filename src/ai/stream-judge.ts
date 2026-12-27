/**
 * The AI's say on a live-stream moment.
 *
 * The stream algorithm finds *where* the audience reacted. Whether that is a
 * clip — a joke that lands, a clutch play, a rage quit — or just chat
 * spamming W for a raid is a judgement about content, which is what a
 * language model is for. Each moment is sent with the transcript around it,
 * the line where the reaction peaked, and what chat actually typed; chat is
 * often the best summary of the moment there is ("he really jumped off the
 * map again KEKW").
 *
 * As in discovery, the model answers in *line numbers*, not timestamps, and
 * every answer is validated and fitted to the clip bounds before it is used.
 */
import type { AIProvider, RequestImage } from './providers/types';
import { ProviderError } from './providers/types';
import { extractJson } from './providers/prompts';
import { CHAMPION_MOMENTS, CHAMPION_POSTS, CHAMPION_TITLES } from './champions';
import { OPENING_TEST, STRANGER_PROPS, STRANGER_TEST, readStranger, strangerCap } from './stranger';
import { MOMENT_KINDS, isMomentKind, playbookPrompt, type MomentKind } from './moment-kinds';
import type { TranscriptLine } from './discovery';

export interface MomentBrief {
  id: string;
  /** The transcript around the moment; ids are positions in this list. */
  lines: TranscriptLine[];
  /** Index into `lines` of the line at the reaction peak. */
  peakLine: number;
  chatSample: string[];
  dominant: string | null;
  clipRequests: number;
  category: string | null;
  /** Clips viewers made of this moment, and the most-watched one's title. */
  viewerClips?: number;
  viewerClipTitle?: string | null;
  /**
   * Seconds (in the same clock as `lines`) of the still frames shown to a
   * model that can see — around the peak for a Short, across the stretch for
   * a long video. Chat says *that* something happened; a frame often says
   * what: a death screen, a victory banner, the streamer out of their chair.
   */
  frameTimes?: number[];
  /** What the signals suggest this moment is — a hint, the model decides. */
  kindHint?: string;
  /** Every thermometer at the peak, in words (chat, voice, screen, AI watch). */
  thermometers?: string;
}

export interface MomentVerdict {
  id: string;
  keep: boolean;
  /** 0-1. */
  score: number;
  startLine: number;
  endLine: number;
  title: string;
  hook: string;
  reason: string;
  description: string;
  hashtags: string[];
  /** Which ideal kind of moment it is, if the model named one. */
  kind: MomentKind | null;
}

export function judgeSystemPrompt(opts: { minSec: number; maxSec: number; mode: 'shorts' | 'long' }): string {
  if (opts.mode === 'long') {
    return `You edit live-stream VODs into long-form YouTube videos. You are given the transcript of one stretch of a stream (a game match, a reaction to a video, a story, a "just chatting" segment) and what chat said during it.

Decide whether this stretch works as a standalone video and give it a title. Reply with JSON only:
{"keep":true,"score":0-100,"kind":"<one of: ${MOMENT_KINDS.join(', ')}>","startLine":<id>,"endLine":<id>,"title":"...","hook":"...","reason":"...","description":"...","hashtags":["#..."]}

- startLine/endLine: trim dead air, "be right back", or unrelated chatter at the edges. Keep the whole thing otherwise; it should run ${Math.round(opts.minSec / 60)}–${Math.round(opts.maxSec / 60)} minutes.
- title: what a viewer would click, in the stream's language, max 70 characters, no lies.
- score: how well it would do as its own video, 0-100: 85+ stands on its own for anyone; 65-84 good for this channel's viewers; 45-64 only for fans; under 45 not a video. keep=false if nothing happens in it.
- keep=false: leave title, hook, description and hashtags empty — only score, kind and reason are read.
- kind: the kind of moment that carries it (a long video is usually a story, a debate, a run of reactions or a match full of clutch plays).

${playbookPrompt()}`;
  }
  return `You cut live-stream VODs into vertical short clips (TikTok, YouTube Shorts, Reels), like StreamLadder's clip finder. You get the transcript of a few minutes of a stream around a moment the audience reacted to, the line where chat's reaction peaked (marked ►), and what chat typed.

Decide whether there is a clip here: something funny, an impressive play, a fail, a rage moment, a wholesome moment, a story with a punchline, a hot take. Chat spamming for a sub, raid, donation alert or giveaway with nothing happening on stream is NOT a clip (keep=false).

${STRANGER_TEST}
A laugh, a fright or a fall that needs no explaining passes both, whoever it happens to.

${OPENING_TEST}
(Here "hook" is the text on screen, so answer only clear; the picture counts too: something already happening is clear.)

Reply with JSON only:
{"anyone":0-10,"halfway":0-10,"clear":0-10,"keep":true,"score":0-100,"kind":"<one of: ${MOMENT_KINDS.join(', ')}>","startLine":<id>,"endLine":<id>,"title":"...","hook":"...","reason":"...","description":"...","hashtags":["#..."]}

- kind: which ideal moment this is, from the list below. Frame the clip the way that kind needs.
- startLine: the first line a viewer needs — the setup, not dead air, never mid-sentence. It is what the first 5 seconds are judged on.
- endLine: after the payoff and the streamer's reaction; stop before it drifts off.
- The clip must include the ► line and run ${opts.minSec}–${opts.maxSec} seconds.
- title: in the stream's language, max 70 characters, scroll-stopping but true (see the titles that win).
- hook: the opening line of text to show on screen.
- reason: one sentence on why it works (or why not), naming what makes this kind of moment land here.
- score: how well it would do as a short, 0-100, on this scale: 85+ a clip people would share and that works with no context; 65-84 a solid clip for this channel's audience; 45-64 only for existing fans; under 45 not a clip. A moment that fits none of the kinds below scores low. Most moments are 45-75; keep 85+ for the few that clearly earn it.
- keep=false: leave title, hook, description and hashtags empty — only score, kind and reason are read. Writing them for a clip nobody will see wastes the time.

${CHAMPION_MOMENTS}

${CHAMPION_TITLES}

${CHAMPION_POSTS}

${playbookPrompt()}`;
}

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

export function judgeUserPrompt(brief: MomentBrief, context: { title: string; channel: string | null; frames?: number }): string {
  const t0 = brief.lines[0]?.start ?? 0;
  const header = [
    `Stream: "${context.title}"${context.channel ? ` by ${context.channel}` : ''}`,
    brief.category ? `Category: ${brief.category}` : null,
    brief.thermometers ? `Thermometers at the ► line: ${brief.thermometers}` : null,
    brief.kindHint ? `The signals suggest: ${brief.kindHint} — confirm or correct it` : null,
    brief.dominant ? `Chat's reaction: mostly ${brief.dominant}` : null,
    brief.clipRequests > 0 ? `Viewers asking to clip it: ${brief.clipRequests}` : null,
    brief.viewerClips
      ? `Viewers already clipped this ${brief.viewerClips} time${brief.viewerClips === 1 ? '' : 's'}${brief.viewerClipTitle ? ` (top clip: "${brief.viewerClipTitle}")` : ''}`
      : null,
  ].filter(Boolean);
  const chat = brief.chatSample.length ? ['What chat typed right after:', ...brief.chatSample.map((c) => `- ${c}`)] : [];
  const frames = context.frames
    ? [`${context.frames} still frame${context.frames === 1 ? '' : 's'} from the stream ${context.frames === 1 ? 'is' : 'are'} attached, in order, taken at ${(brief.frameTimes ?? []).slice(0, context.frames).map((t) => clock(t - t0)).join(', ')} on the transcript clock. Use them to see what was on screen.`, '']
    : [];
  const lines = brief.lines.map(
    (l, i) => `${i === brief.peakLine ? '►' : ' '}L${i} [${clock(l.start - t0)}–${clock(l.end - t0)}] ${l.text}`,
  );
  return [...header, '', ...frames, ...chat, '', 'Transcript:', ...lines].join('\n');
}

export const JUDGE_SCHEMA = {
  type: 'object',
  properties: {
    keep: { type: 'boolean' },
    score: { type: 'number' },
    kind: { type: 'string', enum: [...MOMENT_KINDS] },
    startLine: { type: 'integer' },
    endLine: { type: 'integer' },
    title: { type: 'string' },
    hook: { type: 'string' },
    reason: { type: 'string' },
    description: { type: 'string' },
    hashtags: { type: 'array', items: { type: 'string' } },
  },
  required: ['keep', 'score', 'startLine', 'endLine', 'title', 'reason'],
};

/** A Short answers the two questions first; a long video is for the channel's own viewers and is not asked. */
export const SHORTS_JUDGE_SCHEMA = {
  ...JUDGE_SCHEMA,
  properties: { ...STRANGER_PROPS, ...JUDGE_SCHEMA.properties },
  required: ['anyone', 'halfway', 'clear', ...JUDGE_SCHEMA.required],
};

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export function parseVerdict(raw: string, brief: MomentBrief): MomentVerdict | null {
  let data: Record<string, unknown>;
  try {
    data = extractJson(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const last = brief.lines.length - 1;
  const line = (v: unknown): number | null => {
    const n = typeof v === 'string' ? Number(v.replace(/^L/i, '')) : typeof v === 'number' ? v : NaN;
    if (!Number.isFinite(n)) return null;
    // A few past either edge means "the edge" — models overshoot the list.
    if (n < -3 || n > last + 3) return null;
    return Math.max(0, Math.min(last, Math.round(n)));
  };
  let startLine = line(data.startLine);
  let endLine = line(data.endLine);
  if (startLine === null || endLine === null) return null;
  if (endLine < startLine) [startLine, endLine] = [endLine, startLine];
  const score = typeof data.score === 'number' && Number.isFinite(data.score) ? data.score : 50;
  return {
    id: brief.id,
    keep: data.keep !== false,
    score: Math.max(0, Math.min(strangerCap(readStranger(data)), score > 1 ? score / 100 : score)),
    startLine,
    endLine,
    title: str(data.title, 90),
    hook: str(data.hook, 140),
    reason: str(data.reason, 300),
    description: str(data.description, 600),
    kind: isMomentKind(data.kind) ? data.kind : null,
    hashtags: Array.isArray(data.hashtags)
      ? (data.hashtags as unknown[])
          .map((h) => str(h, 40).replace(/^#?/, '#').replace(/\s+/g, ''))
          .filter((h) => h.length > 1)
          .slice(0, 6)
      : [],
  };
}

export interface JudgeResult {
  verdicts: Map<string, MomentVerdict>;
  failed: number;
  firstError: string | null;
}

export async function judgeMoments(
  provider: AIProvider,
  briefs: MomentBrief[],
  opts: {
    minSec: number;
    maxSec: number;
    mode: 'shorts' | 'long';
    title: string;
    channel: string | null;
    concurrency?: number;
    signal?: AbortSignal;
    onProgress?: (fraction: number) => void;
    /**
     * Still frames for a brief, when the model can see. Best-effort: a frame
     * that cannot be grabbed leaves the judgement to the transcript and chat.
     */
    frames?: (brief: MomentBrief) => Promise<RequestImage[]>;
    /** The stream's brief and the user's preferences, shared by every moment. */
    context?: string;
  },
): Promise<JudgeResult> {
  const system = judgeSystemPrompt(opts);
  const verdicts = new Map<string, MomentVerdict>();
  let failed = 0;
  let firstError: string | null = null;
  let done = 0;
  let fatal = false;

  const queue = briefs.filter((b) => b.lines.length > 0);
  const total = queue.length;
  const run = async (brief: MomentBrief) => {
    if (opts.signal?.aborted || fatal) return;
    try {
      const images = opts.frames ? await opts.frames(brief).catch(() => [] as RequestImage[]) : [];
      const raw = await provider.completeJson({
        system,
        user: judgeUserPrompt(brief, { title: opts.title, channel: opts.channel, frames: images.length }),
        images: images.length ? images : undefined,
        context: opts.context,
        schema: opts.mode === 'shorts' ? SHORTS_JUDGE_SCHEMA : JUDGE_SCHEMA,
        maxTokens: 700,
        temperature: 0.2,
      });
      const verdict = parseVerdict(raw, brief);
      if (verdict) verdicts.set(brief.id, verdict);
      else {
        failed++;
        firstError ??= 'the model did not answer with usable JSON';
      }
    } catch (err) {
      failed++;
      firstError ??= err instanceof ProviderError ? `${err.message} (${err.code})` : (err as Error).message;
      if (err instanceof ProviderError && !err.retryable) fatal = true;
    } finally {
      done++;
      opts.onProgress?.(done / Math.max(1, total));
    }
  };

  const workers = Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 1, queue.length)) }, async () => {
    while (queue.length && !fatal) await run(queue.shift()!);
  });
  await Promise.all(workers);
  if (fatal) failed = total - verdicts.size;
  return { verdicts, failed, firstError };
}
