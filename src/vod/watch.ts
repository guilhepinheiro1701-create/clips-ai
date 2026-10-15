/**
 * The AI watches the stream, the way a clipper scrubs a VOD.
 *
 * A clipper does not read chat logs: they drag through the broadcast and stop
 * where the picture says something happened — a kill feed lighting up, a
 * death screen, a victory banner, the streamer out of their chair, a jump
 * scare — then listen to that bit. This does the same with a model that can
 * see. The low-quality scan copy is cut into contact sheets (a 4×3 grid of
 * frames, one every few seconds), and each sheet goes to the model with what
 * the other thermometers read at each frame — how loud and how bright the
 * voice was, whether it pulsed like laughter, what chat was doing — because a
 * frame alone is silent and a clipper is never deaf.
 *
 * The model answers, per frame, how much it would want to stop and look
 * (0-10) and a short tag of what is on screen. That becomes one more line on
 * the stream's chart — the "AI watch" thermometer — fused with the others
 * before any moment is picked, and its tags go with each moment to the judge.
 *
 * Only keyframes are decoded, so even a long VOD is a few minutes of ffmpeg;
 * the cost is the model calls (one per sheet). So the sheets are watched the
 * way a clipper with little time would — the stretches the other thermometers
 * already find lively first — and the watch stops at a time budget
 * (AI_WATCH_BUDGET_MIN). What was not watched reads as neutral, not boring.
 */
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { env } from '@/lib/env';
import { runCommand } from '@/video/process';
import { extractJson } from '@/ai/providers/prompts';
import { MOMENT_KINDS, playbookPrompt } from '@/ai/moment-kinds';
import type { AIProvider, RequestImage } from '@/ai/providers/types';
import { ProviderError } from '@/ai/providers/types';

export const SHEET_COLS = 4;
export const SHEET_ROWS = 3;
export const PER_SHEET = SHEET_COLS * SHEET_ROWS;

export interface WatchFrame {
  /** VOD seconds. */
  t: number;
  /** 0-1: how much a clipper would want to stop here. */
  interest: number;
  /** What is on screen, in a few words. */
  tag: string;
  /** The kind of moment it looks like, when it looks like one. */
  kind: string | null;
}

export interface WatchResult {
  stepSec: number;
  frames: WatchFrame[];
  sheets: number;
  failedSheets: number;
  /** Sheets left unwatched when the time budget ran out. */
  skippedSheets: number;
  firstError: string | null;
}

/** What the other thermometers read at a moment — the clipper's ears. */
export type EarsAt = (t: number) => string;

/** One frame every `step` seconds, at most `maxFrames` over the whole VOD. */
export function watchStep(durationSec: number, local: boolean): number {
  const maxFrames = local ? 480 : 1200;
  return Math.max(local ? 30 : 15, Math.ceil(durationSec / maxFrames));
}

export function watchSystemPrompt(): string {
  return `You are a professional stream clipper scrubbing through a long live-stream VOD to find the moments worth clipping. You see contact sheets: grids of ${SHEET_COLS}×${SHEET_ROWS} frames read left to right, top to bottom, a few seconds apart. Under each frame number you are told what the audio and chat were doing at that instant — you cannot hear, so use it.

For every frame, decide how much you would want to stop and look at that point, 0-10:
- 8-10: something is clearly happening — a kill feed or victory/defeat banner, a death or game-over screen, a boss down, a jump scare, the streamer visibly screaming, laughing hard or out of their seat, a reveal on screen — especially with a loud or laughing voice and chat exploding.
- 5-7: possibly interesting — tense gameplay, an animated conversation, the streamer reacting to something on screen.
- 0-4: nothing — menus, loading screens, "be right back"/"starting soon" screens, idle chatting, walking around, sponsor slides.

Also give a short tag of what is on screen (max 8 words, in English, e.g. "triple kill in kill feed", "death screen", "streamer laughing at facecam", "BRB screen", "victory banner"), and the kind of moment it looks like if it looks like one, else "none".

${playbookPrompt()}

Reply with JSON only: {"frames":[{"i":<frame number>,"interest":<0-10>,"tag":"...","kind":"<one of: ${MOMENT_KINDS.join(', ')}, none>"}]} — one entry per frame you were shown.`;
}

export const WATCH_SCHEMA = {
  type: 'object',
  properties: {
    frames: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          i: { type: 'integer' },
          interest: { type: 'number' },
          tag: { type: 'string' },
          kind: { type: 'string', enum: [...MOMENT_KINDS, 'none'] },
        },
        required: ['i', 'interest', 'tag', 'kind'],
      },
    },
  },
  required: ['frames'],
};

const clock = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
};

export function watchUserPrompt(frameTimes: number[], firstIndex: number, ears: EarsAt | null): string {
  return [
    `Frames ${firstIndex}–${firstIndex + frameTimes.length - 1}:`,
    ...frameTimes.map((t, k) => `#${firstIndex + k} at ${clock(t)}${ears ? ` — ${ears(t)}` : ''}`),
  ].join('\n');
}

export function parseWatch(raw: string, frameTimes: number[], firstIndex: number): WatchFrame[] {
  let data: unknown;
  try {
    data = extractJson(raw);
  } catch {
    return [];
  }
  const list = (data as { frames?: unknown })?.frames;
  if (!Array.isArray(list)) return [];
  const out = new Map<number, WatchFrame>();
  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const i = Number(r.i) - firstIndex;
    if (!Number.isInteger(i) || i < 0 || i >= frameTimes.length) continue;
    const interest = Number(r.interest);
    if (!Number.isFinite(interest)) continue;
    out.set(i, {
      t: frameTimes[i],
      interest: Math.max(0, Math.min(1, interest > 10 ? interest / 100 : interest / 10)),
      tag: typeof r.tag === 'string' ? r.tag.replace(/\s+/g, ' ').trim().slice(0, 60) : '',
      kind: typeof r.kind === 'string' && (MOMENT_KINDS as readonly string[]).includes(r.kind) ? r.kind : null,
    });
  }
  return [...out.values()].sort((a, b) => a.t - b.t);
}

/** Cut the scan copy into contact sheets: keyframes only, one every `stepSec`. */
export async function contactSheets(
  filePath: string,
  dir: string,
  stepSec: number,
  options: { signal?: AbortSignal } = {},
): Promise<string[]> {
  await runCommand(
    env.FFMPEG_PATH,
    [
      '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
      '-skip_frame', 'nokey',
      '-i', filePath,
      '-an',
      '-vf', `fps=1/${stepSec},scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2,tile=${SHEET_COLS}x${SHEET_ROWS}`,
      '-q:v', '5',
      path.join(dir, 'sheet-%05d.jpg'),
    ],
    { signal: options.signal, timeoutMs: 2 * 60 * 60 * 1000 },
  );
  return (await readdir(dir)).filter((f) => /^sheet-\d+\.jpg$/.test(f)).sort().map((f) => path.join(dir, f));
}

export async function watchStream(
  provider: AIProvider,
  filePath: string,
  durationSec: number,
  options: {
    ears?: EarsAt | null;
    context?: string;
    signal?: AbortSignal;
    onProgress?: (fraction: number) => void;
    /** How lively a stretch already looks (any scale); higher is watched first. */
    priority?: (fromSec: number, toSec: number) => number;
    /** Stop starting new sheets after this long. 0 or unset: no budget. */
    budgetMs?: number;
  } = {},
): Promise<WatchResult> {
  const local = provider.id === 'ollama';
  const stepSec = watchStep(durationSec, local);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-watch-'));
  try {
    const sheets = await contactSheets(filePath, dir, stepSec, options);
    // fps=1/step keeps the frame nearest each multiple of the step.
    const timeOf = (n: number) => n * stepSec;
    const frames: WatchFrame[] = [];
    let failed = 0;
    let firstError: string | null = null;
    let done = 0;
    let fatal = false;
    let skipped = 0;
    const startedAt = Date.now();
    const overBudget = () => Boolean(options.budgetMs && options.budgetMs > 0 && Date.now() - startedAt > options.budgetMs);
    const span = (k: number) => [timeOf(k * PER_SHEET), Math.min(durationSec, timeOf((k + 1) * PER_SHEET))] as const;
    const queue = sheets.map((file, k) => ({ file, k, rank: options.priority ? options.priority(...span(k)) : 0 }));
    // Liveliest first; ties (and no priority) keep the stream's order.
    queue.sort((a, b) => b.rank - a.rank || a.k - b.k);
    const system = watchSystemPrompt();

    const run = async ({ file, k }: { file: string; k: number }) => {
      if (options.signal?.aborted || fatal) return;
      const first = k * PER_SHEET;
      const times = Array.from({ length: PER_SHEET }, (_, j) => timeOf(first + j)).filter((t) => t < durationSec);
      try {
        const image: RequestImage = { data: await readFile(file), mediaType: 'image/jpeg' };
        const raw = await provider.completeJson({
          system,
          context: options.context,
          user: watchUserPrompt(times, first, options.ears ?? null),
          images: [image],
          schema: WATCH_SCHEMA,
          maxTokens: 1400,
          temperature: 0.2,
        });
        const got = parseWatch(raw, times, first);
        if (!got.length) {
          failed++;
          firstError ??= 'the model did not rate the frames';
        }
        frames.push(...got);
      } catch (err) {
        failed++;
        firstError ??= err instanceof ProviderError ? `${err.message} (${err.code})` : (err as Error).message;
        if (err instanceof ProviderError && !err.retryable) fatal = true;
      } finally {
        options.onProgress?.(++done / Math.max(1, sheets.length));
      }
    };
    await Promise.all(
      Array.from({ length: Math.max(1, Math.min(local ? 1 : 4, queue.length)) }, async () => {
        while (queue.length && !fatal) {
          if (overBudget()) {
            skipped += queue.length;
            queue.length = 0;
            options.onProgress?.(1);
            break;
          }
          await run(queue.shift()!);
        }
      }),
    );
    if (fatal) failed = sheets.length - skipped - Math.ceil(frames.length / PER_SHEET);
    frames.sort((a, b) => a.t - b.t);
    return { stepSec, frames, sheets: sheets.length, failedSheets: failed, skippedSheets: skipped, firstError };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * The watch as a per-bin series (0-1), held between frames, for the timeline.
 * Stretches nobody watched (the budget ran out, or a sheet failed) get the
 * median interest: unknown is not the same as dull.
 */
export function watchSeries(frames: WatchFrame[], stepSec: number, durationSec: number, binSec = 1): number[] | null {
  if (!frames.length) return null;
  const n = Math.max(1, Math.ceil(durationSec / binSec));
  const sorted = frames.map((f) => f.interest).sort((a, b) => a - b);
  const neutral = sorted[Math.floor((sorted.length - 1) / 2)];
  const out = new Array<number>(n).fill(0);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const t = i * binSec;
    while (k + 1 < frames.length && Math.abs(frames[k + 1].t - t) <= Math.abs(frames[k].t - t)) k++;
    out[i] = Math.abs(frames[k].t - t) <= stepSec ? frames[k].interest : neutral;
  }
  return out;
}

/** The frame nearest a time, within one step — for naming and judging a moment. */
export function watchAt(frames: WatchFrame[] | null | undefined, t: number, stepSec: number): WatchFrame | null {
  if (!frames?.length) return null;
  let best: WatchFrame | null = null;
  for (const f of frames) {
    if (Math.abs(f.t - t) > stepSec * 1.5) continue;
    if (!best || f.interest > best.interest) best = f;
  }
  return best;
}
