/**
 * Recording what users do with clips, and turning it into what the pipeline
 * learns from (see `src/ai/taste.ts`).
 *
 * Recording is best-effort by design: it runs beside a user's action (a
 * render, a delete, a trim), and a failure to note it must never fail that
 * action — so every write here swallows its error.
 */
import { prisma } from '@/lib/db';
import { readVodState } from '@/vod/state';
import { audienceExamples, channelKey, learnEdges, learnTaste, weighForChannel, type ClipExamples, type EdgeHabit, type FeedbackExample, type FeedbackFamily, type TasteModel } from '@/ai/taste';
import { toJson } from '@/lib/json';
import { factorLabel } from '@/types';

/** The most recent examples a profile is learned from: taste changes. */
const HISTORY = 400;
/** Clips of each verdict shown to the judge as examples. */
const EXAMPLES_EACH = 3;

interface ClipForFeedback {
  id: string;
  start: number;
  end: number;
  index?: number;
  projectId?: string;
  title?: string | null;
  transcript?: string | null;
  project: { userId: string; video?: { vod?: unknown } | null };
}

/** What a verdict remembers about the clip itself: its place in the list, and what it was. */
function about(clip: ClipForFeedback) {
  return {
    rank: typeof clip.index === 'number' ? clip.index : null,
    projectId: clip.projectId ?? null,
    title: clip.title ? clip.title.slice(0, 200) : null,
    excerpt: clip.transcript ? clip.transcript.replace(/\s+/g, ' ').trim().slice(0, 600) : null,
    channel: channelKey(readVodState(clip.project.video?.vod ?? null)?.info.channel),
  };
}

function familyOf(clip: ClipForFeedback): FeedbackFamily {
  const vod = readVodState(clip.project.video?.vod ?? null);
  return vod ? vod.mode : 'video';
}

async function scoreOf(clipId: string) {
  return prisma.clipScore.findUnique({ where: { clipId }, select: { factors: true, total: true } });
}

function numericFactors(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

async function safely(what: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.warn(`[feedback] could not record ${what}:`, (err as Error).message);
  }
}

export const feedbackService = {
  /** The user rendered it: they want this clip. */
  async kept(clip: ClipForFeedback): Promise<void> {
    await safely('kept', async () => {
      const score = await scoreOf(clip.id);
      if (!score) return;
      await prisma.clipFeedback.upsert({
        where: { clipId_kind: { clipId: clip.id, kind: 'kept' } },
        create: {
          userId: clip.project.userId,
          clipId: clip.id,
          kind: 'kept',
          family: familyOf(clip),
          factors: toJson(numericFactors(score.factors)),
          scoreTotal: score.total,
          ...about(clip),
        },
        update: {},
      });
    });
  },

  /**
   * The user deleted it. A clip they already rendered is not a rejection —
   * that is tidying up after exporting — so it is left as kept.
   */
  async rejected(clip: ClipForFeedback): Promise<void> {
    await safely('rejected', async () => {
      const [score, kept] = await Promise.all([
        scoreOf(clip.id),
        prisma.clipFeedback.findUnique({ where: { clipId_kind: { clipId: clip.id, kind: 'kept' } }, select: { id: true } }),
      ]);
      if (!score || kept) return;
      await prisma.clipFeedback.upsert({
        where: { clipId_kind: { clipId: clip.id, kind: 'rejected' } },
        create: {
          userId: clip.project.userId,
          clipId: clip.id,
          kind: 'rejected',
          family: familyOf(clip),
          factors: toJson(numericFactors(score.factors)),
          scoreTotal: score.total,
          ...about(clip),
        },
        update: {},
      });
    });
  },

  /**
   * The user moved the clip's edges. The first move remembers where the
   * pipeline had put them; later moves update how far from there they are.
   */
  async trimmed(clip: ClipForFeedback, next: { start: number; end: number }): Promise<void> {
    await safely('trimmed', async () => {
      const score = await scoreOf(clip.id);
      if (!score) return;
      const existing = await prisma.clipFeedback.findUnique({
        where: { clipId_kind: { clipId: clip.id, kind: 'trimmed' } },
        select: { origStart: true, origEnd: true },
      });
      const origStart = existing?.origStart ?? clip.start;
      const origEnd = existing?.origEnd ?? clip.end;
      const deltas = { startDelta: next.start - origStart, endDelta: next.end - origEnd };
      await prisma.clipFeedback.upsert({
        where: { clipId_kind: { clipId: clip.id, kind: 'trimmed' } },
        create: {
          userId: clip.project.userId,
          clipId: clip.id,
          kind: 'trimmed',
          family: familyOf(clip),
          factors: toJson(numericFactors(score.factors)),
          scoreTotal: score.total,
          origStart,
          origEnd,
          ...deltas,
          ...about(clip),
        },
        update: deltas,
      });
    });
  },

  /** What the pipeline should lean toward for this user and kind of source. */
  async profile(userId: string, family: FeedbackFamily, channel: string | null = null): Promise<LearnedProfile> {
    const history = await prisma.clipFeedback.findMany({
      where: { userId, family },
      orderBy: { createdAt: 'desc' },
      take: HISTORY,
      select: { kind: true, factors: true, startDelta: true, endDelta: true, channel: true },
    });
    // A stream's own channel counts double once it has enough verdicts.
    const weighed = weighForChannel(history, channel);
    const rows = weighed.rows;
    const examples: FeedbackExample[] = rows
      .filter((r) => r.kind === 'kept' || r.kind === 'rejected')
      .map((r) => ({ kind: r.kind as 'kept' | 'rejected', factors: numericFactors(r.factors) }));
    const trims = history
      .filter((r) => r.kind === 'trimmed' && r.startDelta !== null && r.endDelta !== null)
      .map((r) => ({ startDelta: r.startDelta!, endDelta: r.endDelta! }));
    // The most recent kept and deleted clips with their text, shown to the judge as examples.
    const shown = await prisma.clipFeedback.findMany({
      where: { userId, family, kind: { in: ['kept', 'rejected'] }, excerpt: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 40,
      select: { kind: true, title: true, excerpt: true, channel: true },
    });
    // This channel's own clips first among the examples the judge is shown.
    const key = channelKey(channel);
    const ordered = key ? [...shown].sort((a, b) => Number(b.channel === key) - Number(a.channel === key)) : shown;
    const pick = (kind: string) =>
      ordered
        .filter((r) => r.kind === kind && r.excerpt && r.excerpt.length >= 40)
        .slice(0, EXAMPLES_EACH)
        .map((r) => ({ title: r.title, excerpt: r.excerpt! }));
    // Posted at least two days ago: younger ones are still being shown around.
    const posted = await prisma.socialPost.findMany({
      where: { userId, status: 'published', views: { not: null }, publishedAt: { lt: new Date(Date.now() - 2 * 86_400_000) }, clip: { is: { transcript: { not: '' } } } },
      orderBy: { publishedAt: 'desc' },
      take: 300,
      select: { platform: true, views: true, title: true, clip: { select: { title: true, transcript: true, start: true, end: true } } },
    });
    const audience = audienceExamples(
      posted.map((p) => ({ platform: p.platform, views: p.views!, title: p.title || p.clip!.title, excerpt: p.clip!.transcript.replace(/\s+/g, ' ').trim().slice(0, 600), durationSec: p.clip!.end - p.clip!.start })),
    );
    return {
      family,
      examples: { kept: pick('kept'), rejected: pick('rejected'), ...audience },
      taste: learnTaste(examples),
      edges: learnEdges(trims, family),
      counts: {
        kept: history.filter((e) => e.kind === 'kept').length,
        rejected: history.filter((e) => e.kind === 'rejected').length,
        trimmed: trims.length,
      },
      channel: weighed.applied && channel ? { name: channel, verdicts: weighed.ownVerdicts } : null,
    };
  },

  async reset(userId: string): Promise<number> {
    const { count } = await prisma.clipFeedback.deleteMany({ where: { userId } });
    return count;
  },
};

export interface LearnedProfile {
  /** Recent kept and deleted clips, shown to the AI judge (taste.ts examplesPrompt). */
  examples: ClipExamples;
  family: FeedbackFamily;
  taste: TasteModel | null;
  edges: EdgeHabit | null;
  counts: { kept: number; rejected: number; trimmed: number };
  /** Set when this channel's own verdicts were weighed in (weighForChannel). */
  channel?: { name: string; verdicts: number } | null;
}

/** One line for the job log: what was learned, and from how much. */
export function describeLearned(learned: LearnedProfile): string {
  const parts: string[] = [];
  if (learned.taste) {
    const likes = learned.taste.drivers.map((d) => `${d.direction > 0 ? 'more' : 'less'} ${factorLabel(d.factor).toLowerCase()}`);
    parts.push(
      `scores lean toward the ${learned.taste.kept} clips you kept over the ${learned.taste.rejected} you deleted` +
        (likes.length ? ` (${likes.join(', ')})` : ''),
    );
  }
  if (learned.edges) {
    const move = (sec: number, early: string, late: string) =>
      Math.abs(sec) < 0.4 ? null : `${sec < 0 ? early : late} ${Math.abs(sec).toFixed(1)}s`;
    const edges = [move(learned.edges.startOffset, 'start earlier by', 'start later by'), move(learned.edges.endOffset, 'end earlier by', 'end later by')].filter(Boolean);
    parts.push(`edges follow your trims on ${learned.edges.examples} clips (${edges.join(', ')})`);
  }
  const shown = learned.examples.kept.length + learned.examples.rejected.length;
  if (shown >= 2) {
    parts.push(`the AI judge is shown ${learned.examples.kept.length} clip${learned.examples.kept.length === 1 ? '' : 's'} you kept and ${learned.examples.rejected.length} you deleted as examples`);
  }
  const crowd = (learned.examples.watched?.length ?? 0);
  if (crowd >= 2) parts.push(`and the ${crowd} posted clips that ran furthest on your accounts, next to ${learned.examples.ignored?.length ?? 0} people passed on`);
  if (learned.channel) {
    parts.push(`your ${learned.channel.verdicts} verdicts on ${learned.channel.name}'s clips count double`);
  }
  if (!parts.length) return '';
  return `Learned from your edits: ${parts.join('; ')}.`;
}
