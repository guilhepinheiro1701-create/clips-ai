/**
 * The map of a live: what the streamer was doing, in order.
 *
 *   Opening > React > Counter-Strike 2 > Break > Fortnite > Closing
 *
 * A long video is one of these activities (or a stretch of one), so knowing
 * where each begins and what it is decides which long videos a live gives and
 * what they are called. The edges come from periods.ts (Twitch chapters, a
 * lasting change in the picture or the voice, dead air); this names what lies
 * between them:
 *
 *   - the opening and the closing: the "starting soon" screen and warm-up at
 *     the start, the goodbye and raid at the end — short stretches at the
 *     edges of the broadcast, set off by an activity change or dead air;
 *   - breaks: a still picture and a silent streamer for two minutes or more;
 *   - the rest by its Twitch chapter when there is one ("Just Chatting" is
 *     chatting, a game title is that game);
 *   - otherwise by what the AI saw: the tags it gave while watching, or one
 *     contact sheet of the stretch shown to a model that can see.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { env } from '@/lib/env';
import { runCommand } from '@/video/process';
import { extractJson } from '@/ai/providers/prompts';
import type { AIProvider } from '@/ai/providers/types';
import type { VodChapter } from './types';

export const ACTIVITY_KINDS = ['opening', 'closing', 'break', 'game', 'react', 'chatting', 'other'] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export interface StreamActivity {
  /** VOD seconds. */
  start: number;
  end: number;
  kind: ActivityKind;
  /** "Counter-Strike 2", "React", "Opening"… */
  name: string;
  /** Where the name came from. */
  source: 'signals' | 'chapter' | 'watch' | 'ai';
}

/** Longest stretch at either end of the live that can be its opening or closing. */
export const EDGE_SEC = 15 * 60;
/** Shortest dead air in the middle that counts as a break. */
export const BREAK_SEC = 2 * 60;

const KIND_NAMES: Record<ActivityKind, string> = {
  opening: 'Opening',
  closing: 'Closing',
  break: 'Break',
  game: 'Game',
  react: 'React',
  chatting: 'Just Chatting',
  other: 'Activity',
};

/** What a chapter or category title says the stretch is. */
export function kindFromTitle(title: string): { kind: ActivityKind; name: string } {
  const t = title.trim();
  if (/just chatting|conversando|bate.?papo|talk shows?|irl/i.test(t)) return { kind: 'chatting', name: 'Just Chatting' };
  if (/react|reagindo|watch ?party|assistindo|youtube|tiktok/i.test(t)) return { kind: 'react', name: t || 'React' };
  if (/starting soon|come[çc]ando|intro|abertura/i.test(t)) return { kind: 'opening', name: 'Opening' };
  if (/ending|encerr|outro|tchau|raid/i.test(t)) return { kind: 'closing', name: 'Closing' };
  if (/brb|be right back|j[aá] volto|pausa|intervalo/i.test(t)) return { kind: 'break', name: 'Break' };
  return { kind: 'game', name: t || 'Game' };
}

/** What the AI's watch tags over a stretch say it is, when they agree. */
export function kindFromTags(tags: string[]): { kind: ActivityKind; name: string } | null {
  if (tags.length < 3) return null;
  const share = (re: RegExp) => tags.filter((t) => re.test(t)).length / tags.length;
  if (share(/starting soon|come[çc]ando|intro screen|countdown/i) >= 0.5) return { kind: 'opening', name: 'Opening' };
  if (share(/ending screen|stream ending|goodbye|raid|encerr|tchau/i) >= 0.5) return { kind: 'closing', name: 'Closing' };
  if (share(/brb|be right back|pause|offline/i) >= 0.5) return { kind: 'break', name: 'Break' };
  if (share(/youtube|video player|browser|tiktok|twitter|reddit|watching a video|react/i) >= 0.4) return { kind: 'react', name: 'React' };
  if (share(/facecam|webcam|talking to (the )?camera|chatting|just chatting|streamer talking/i) >= 0.5) return { kind: 'chatting', name: 'Just Chatting' };
  if (share(/kill|match|round|game|hud|scoreboard|map|lobby|player|enemy|weapon|level|boss/i) >= 0.4) return { kind: 'game', name: 'Gameplay' };
  return null;
}

/**
 * Cut a live into activities. `edges` are where an activity changes (seconds,
 * chapter starts included); `dead` the stretches of dead air.
 */
export function mapActivities(input: {
  durationSec: number;
  edges: number[];
  dead: Array<{ start: number; end: number }>;
  chapters: VodChapter[];
  tags?: Array<{ t: number; tag: string }>;
}): StreamActivity[] {
  const { durationSec } = input;
  if (durationSec <= 0) return [];
  // Dead air at the very start or end is the opening's or closing's
  // "starting soon" / "ending" screen, not a break of its own.
  const breaks = input.dead.filter(
    (d) => d.end - d.start >= BREAK_SEC && d.start > 60 && d.end < durationSec - 60,
  );
  const cuts = new Set<number>([0, durationSec]);
  for (const e of input.edges) if (e > 0 && e < durationSec) cuts.add(Math.round(e));
  for (const b of breaks) {
    cuts.add(Math.round(b.start));
    cuts.add(Math.round(b.end));
  }
  const points = [...cuts].sort((a, b) => a - b);

  const out: StreamActivity[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const start = points[i];
    const end = points[i + 1];
    if (end - start < 30) continue;
    const mid = (start + end) / 2;
    const isBreak = breaks.some((b) => b.start <= start + 5 && b.end >= end - 5);
    const chapter = input.chapters.find((c) => mid >= c.start && mid < c.end);
    let kind: ActivityKind = 'other';
    let name = '';
    let source: StreamActivity['source'] = 'signals';
    if (isBreak) {
      kind = 'break';
    } else if (chapter) {
      ({ kind, name } = kindFromTitle(chapter.title));
      source = 'chapter';
    } else {
      const seen = kindFromTags((input.tags ?? []).filter((x) => x.t >= start && x.t < end).map((x) => x.tag));
      if (seen) {
        ({ kind, name } = seen);
        source = 'watch';
      }
    }
    out.push({ start, end, kind, name: name || KIND_NAMES[kind], source });
  }

  // The edges of the live. Lives do not follow one script: many open straight
  // into a game and end mid-match, so a short first or last stretch is the
  // opening or closing only with evidence of it — a still, quiet picture
  // ("starting soon", "ending" screens) over much of it. Otherwise it keeps
  // what it is, and the model that sees it (nameActivities) may still call it
  // an opening or a closing. Chapters and watch tags that named it are kept.
  const stillShare = (a: StreamActivity) =>
    input.dead.reduce((sum, d) => sum + Math.max(0, Math.min(d.end, a.end) - Math.max(d.start, a.start)), 0) / Math.max(1, a.end - a.start);
  const first = out[0];
  if (first && out.length > 1 && first.source === 'signals' && first.end <= EDGE_SEC && stillShare(first) >= 0.4) {
    Object.assign(first, { kind: 'opening', name: 'Opening' });
  }
  const last = out[out.length - 1];
  if (last && last !== first && out.length > 1 && last.source === 'signals' && durationSec - last.start <= EDGE_SEC && stillShare(last) >= 0.4) {
    Object.assign(last, { kind: 'closing', name: 'Closing' });
  }

  // Neighbours of the same kind and name are one activity.
  const merged: StreamActivity[] = [];
  for (const a of out) {
    const prev = merged[merged.length - 1];
    if (prev && prev.kind === a.kind && prev.name === a.name && a.kind !== 'other') prev.end = a.end;
    else merged.push({ ...a });
  }
  // Unnamed stretches are numbered, so the map still reads.
  let n = 0;
  for (const a of merged) if (a.kind === 'other') a.name = `Part ${++n}`;
  return merged;
}

/** The activity a moment of the live falls in. */
export function activityAt(activities: StreamActivity[], t: number): StreamActivity | null {
  return activities.find((a) => t >= a.start && t < a.end) ?? activities[activities.length - 1] ?? null;
}

const clock = (sec: number) => {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, '0')}` : `${m} min`;
};

/** "Opening (0 min–6 min) > React (6 min–41 min) > …" */
export function describeMap(activities: StreamActivity[]): string {
  return activities.map((a) => `${a.name} (${clock(a.start)}–${clock(a.end)})`).join(' > ');
}

// --- Naming with a model that can see ---------------------------------------

const NAME_SYSTEM = `You see a contact sheet: 12 frames from one stretch of a live stream, in order, left to right and top to bottom. Say what the streamer is doing in this stretch.

- "game": playing a video game. Name the game as precisely as you can tell from the HUD, menus and art (e.g. "Counter-Strike 2", "Fortnite", "GTA V RP", "Minecraft", "League of Legends"). If you cannot tell which game, name it "Gameplay".
- "react": watching and commenting a video, a stream, a website or social media.
- "chatting": talking to chat or guests on camera, no game.
- "opening": a "starting soon" screen or warming up before the content.
- "closing": saying goodbye, an ending screen, a raid.
- "break": a "be right back" screen or the streamer away.
- "other": anything else; name it in 1-4 words.

Reply with JSON only: {"kind":"<game|react|chatting|opening|closing|break|other>","name":"<short name>"}`;

/**
 * Name the activities the signals could not, one contact sheet each, with a
 * model that sees images. Activities that keep failing keep their names.
 */
export async function nameActivities(
  provider: AIProvider,
  scanPath: string,
  activities: StreamActivity[],
  options: { signal?: AbortSignal; minSec?: number } = {},
): Promise<StreamActivity[]> {
  const minSec = options.minSec ?? 3 * 60;
  const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-activity-'));
  try {
    const named = activities.map((a) => ({ ...a }));
    for (const [i, a] of named.entries()) {
      if (options.signal?.aborted) break;
      if (a.source === 'chapter' || a.kind === 'break' || a.end - a.start < minSec) continue;
      const sheet = path.join(dir, `a${i}.jpg`);
      try {
        // Twelve frames spread over the stretch, keyframes only (fast seeks).
        const span = a.end - a.start;
        const step = span / 13;
        await runCommand(
          env.FFMPEG_PATH,
          [
            '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
            '-ss', (a.start + step / 2).toFixed(1),
            '-t', (span - step).toFixed(1),
            '-skip_frame', 'nokey',
            '-i', scanPath,
            '-an',
            '-vf', `fps=1/${Math.max(1, step).toFixed(2)},scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2,tile=4x3`,
            '-frames:v', '1',
            '-q:v', '5',
            sheet,
          ],
          { signal: options.signal, timeoutMs: 10 * 60 * 1000 },
        );
        const raw = await provider.completeJson({
          system: NAME_SYSTEM,
          user: `Stretch ${i + 1} of the live, ${Math.round(span / 60)} minutes long.`,
          images: [{ data: await readFile(sheet), mediaType: 'image/jpeg' }],
          schema: {
            type: 'object',
            properties: { kind: { type: 'string', enum: [...ACTIVITY_KINDS] }, name: { type: 'string' } },
            required: ['kind', 'name'],
          },
          maxTokens: 120,
          temperature: 0.1,
        });
        const got = extractJson(raw) as { kind?: string; name?: string } | null;
        const kind = ACTIVITY_KINDS.find((k) => k === got?.kind);
        if (!kind) continue;
        // An opening or closing only where it can be: near the edges of the live.
        const total = named[named.length - 1]?.end ?? a.end;
        if (kind === 'opening' && a.start > EDGE_SEC) continue;
        if (kind === 'closing' && total - a.end > EDGE_SEC) continue;
        const name = (got?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
        Object.assign(a, { kind, name: kind === 'opening' ? 'Opening' : kind === 'closing' ? 'Closing' : name || KIND_NAMES[kind], source: 'ai' });
      } catch {
        // Unnamed is fine: the map still has its edges.
      } finally {
        await rm(sheet, { force: true }).catch(() => {});
      }
    }
    // Two stretches the model called the same game are one activity.
    const merged: StreamActivity[] = [];
    for (const a of named) {
      const prev = merged[merged.length - 1];
      if (prev && prev.kind === a.kind && prev.name === a.name && a.kind !== 'other') prev.end = a.end;
      else merged.push(a);
    }
    return merged;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
