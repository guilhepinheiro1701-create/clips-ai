/**
 * Revisão: the review queue between Claude's edit and a post.
 *
 * Claude (over MCP) submits a rendered clip with the text it proposes for
 * each platform. The owner plays it, edits the text, leaves notes on editing
 * problems (at a time in the clip or about the whole clip) and asks for a
 * fix; Claude reads the open notes, fixes and re-renders the clip, and marks
 * the notes resolved, which hands the item back to the owner. Posting from
 * here is the owner's approval: it happens only when the owner clicks a post
 * button, approves the item for Claude to schedule ("Aprovar"), or tells
 * Claude in chat to post.
 */
import { campaignByName } from '@/features/plan/plan-posts';
import { kindLabel } from '@/lib/words';
import 'server-only';
import { notificationService } from '@/services/notifications';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';
import { inPortuguese } from '@/lib/errors-pt';
import { ACTIVE, createPosts, listPosts, type PostDto, type PostTarget } from './service';
import { PLATFORMS, type Platform } from './types';
import { lightCopyOf } from '@/services/review-copy';
import { TIKTOK_PUBLIC } from '@/lib/autopost';
import { winningPost } from '@/lib/post-style';
import { cleanPoll } from '@/lib/poll';

export interface PlatformText {
  title: string;
  caption: string;
  hashtags: string[];
  /** YouTube: public | unlisted | private. TikTok: a creator_info privacy level. */
  privacy?: string | null;
  /** YouTube category id. */
  categoryId?: string;
  /** Two to four options; the caption is the question (lib/poll.ts). */
  poll?: string[];
}
export type ReviewTexts = Partial<Record<Platform, PlatformText>>;

/**
 * pending: the owner's turn. fix_requested: Claude's turn. approved: the
 * owner approved the edit and its text without posting; Claude picks the
 * time and schedules it (schedule_review_item). archived.
 */
export const REVIEW_STATUSES = ['pending', 'fix_requested', 'approved', 'archived'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

const include = {
  notes: { orderBy: { createdAt: 'asc' as const } },
  clip: {
    select: {
      id: true,
      title: true,
      description: true,
      hashtags: true,
      start: true,
      end: true,
      thumbnailKey: true,
      momentKind: true,
      score: { select: { total: true } },
      project: { select: { id: true, name: true } },
      renderJobs: {
        orderBy: { createdAt: 'desc' as const },
        take: 1,
        select: { id: true, status: true, progress: true, outputKey: true, durationSec: true, finishedAt: true, errorMessage: true },
      },
    },
  },
};
type ItemRow = Awaited<ReturnType<typeof prisma.reviewItem.findFirstOrThrow<{ include: typeof include }>>>;

function cleanText(t: Partial<PlatformText> | undefined): PlatformText | undefined {
  if (!t) return undefined;
  return {
    title: String(t.title ?? '').slice(0, 100),
    caption: String(t.caption ?? '').slice(0, 5000),
    hashtags: (Array.isArray(t.hashtags) ? t.hashtags : []).map((h) => String(h).trim().replace(/^#+/, '')).filter(Boolean).slice(0, 30),
    ...(t.privacy ? { privacy: String(t.privacy) } : {}),
    ...(t.categoryId ? { categoryId: String(t.categoryId) } : {}),
    ...(t.poll ? { poll: cleanPoll(t.poll) } : {}),
  };
}

/** Merge new per-platform text over the old one. */
function mergeTexts(old: ReviewTexts | null, change: ReviewTexts | undefined): ReviewTexts {
  const out: ReviewTexts = { ...(old ?? {}) };
  for (const p of PLATFORMS) {
    const t = cleanText(change?.[p]);
    // A screen that knows no polls sends none: the one there stays. An empty list takes it off.
    if (t) out[p] = { ...(old?.[p]?.poll ? { poll: old[p].poll } : {}), ...t };
  }
  return out;
}

function campaignOf(projectName: string) {
  const c = campaignByName(projectName);
  return c && { name: c.name, hashtag: c.hashtag, mentions: c.mentions };
}

function itemDto(row: ItemRow, posts: PostDto[], lightKey: string | null = null) {
  const render = row.clip.renderJobs[0] ?? null;
  const live = posts.filter((p) => ACTIVE.includes(p.status));
  return {
    id: row.id,
    status: row.status as ReviewStatus,
    message: row.message,
    texts: (row.texts as ReviewTexts | null) ?? {},
    clip: {
      id: row.clip.id,
      title: row.clip.title,
      description: row.clip.description,
      hashtags: row.clip.hashtags,
      durationSec: Math.max(0, row.clip.end - row.clip.start),
      projectId: row.clip.project.id,
      projectName: row.clip.project.name,
      thumbnailKey: row.clip.thumbnailKey,
      momentKind: row.clip.momentKind,
      momentLabel: row.clip.momentKind ? kindLabel(row.clip.momentKind) : null,
      /** The championship this project cuts for: its hashtag and mentions are offered while writing the post. */
      campaign: campaignOf(row.clip.project.name),
      score: row.clip.score?.total ?? null,
    },
    /** `lightKey`: a small copy for watching on the phone (services/review-copy.ts), once it is made. */
    render: render ? { ...render, errorMessage: inPortuguese(render.errorMessage), ready: render.status === 'COMPLETED' && Boolean(render.outputKey), lightKey } : null,
    notes: row.notes.map((n) => ({ id: n.id, atSec: n.atSec, text: n.text, status: n.status, resolution: n.resolution, createdAt: n.createdAt, resolvedAt: n.resolvedAt })),
    /** The live (or last failed) post per platform. */
    posts: Object.fromEntries(PLATFORMS.map((p) => [p, live.find((x) => x.platform === p) ?? posts.find((x) => x.platform === p) ?? null])) as Record<
      Platform,
      PostDto | null
    >,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
export type ReviewItemDto = ReturnType<typeof itemDto>;

async function withPosts(userId: string, rows: ItemRow[]) {
  const light = await lightKeys(rows);
  return Promise.all(rows.map(async (r) => itemDto(r, await listPosts(userId, { clipId: r.clipId }), light.get(r.id) ?? null)));
}

const WATCH_ORDER: Record<string, number> = { pending: 0, fix_requested: 1, approved: 2 };

/**
 * The light copies the open items have, asking for the missing ones in the
 * order the owner will watch them: waiting for review first.
 */
async function lightKeys(rows: ItemRow[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const order = rows.filter((r) => r.status in WATCH_ORDER).sort((a, b) => WATCH_ORDER[a.status]! - WATCH_ORDER[b.status]!);
  for (const row of order) {
    const render = row.clip.renderJobs[0];
    if (render?.status !== 'COMPLETED' || !render.outputKey) continue;
    const key = await lightCopyOf(render.outputKey);
    if (key) out.set(row.id, key);
  }
  return out;
}

async function owned(userId: string, id: string): Promise<ItemRow> {
  const row = await prisma.reviewItem.findFirst({ where: { id, userId }, include });
  if (!row) throw errors.notFound('Review item');
  return row;
}

export async function listReview(userId: string, status?: ReviewStatus | 'open') {
  const where = status === 'open' ? { status: { in: ['pending', 'fix_requested', 'approved'] } } : status ? { status } : {};
  const rows = await prisma.reviewItem.findMany({ where: { userId, ...where }, orderBy: { updatedAt: 'desc' }, take: 100, include });
  return withPosts(userId, rows);
}

export async function getReview(userId: string, id: string) {
  const [dto] = await withPosts(userId, [await owned(userId, id)]);
  return dto!;
}

/** Put a clip up for review (or update its proposal): the owner's turn again. */
/** Proposed texts in the pattern of the most viewed posts (lib/post-style.ts). */
function inPattern(texts: ReviewTexts | undefined, projectName: string): ReviewTexts | undefined {
  if (!texts) return undefined;
  const campaign = campaignOf(projectName);
  return Object.fromEntries(PLATFORMS.flatMap((p) => { const t = cleanText(texts[p]); return t ? [[p, winningPost(p, t, campaign)]] : []; }));
}

export async function submitForReview(userId: string, input: { clipId: string; texts?: ReviewTexts; message?: string | null }) {
  const clip = await prisma.clip.findFirst({ where: { id: input.clipId, project: { userId } }, select: { id: true, title: true, thumbnailKey: true, project: { select: { name: true } } } });
  if (!clip) throw errors.notFound('Clip');
  const existing = await prisma.reviewItem.findUnique({ where: { clipId: clip.id } });
  const texts = mergeTexts((existing?.texts as ReviewTexts | null) ?? null, inPattern(input.texts, clip.project.name)) as object;
  const row = existing
    ? await prisma.reviewItem.update({ where: { id: existing.id }, data: { texts, status: 'pending', ...(input.message !== undefined ? { message: input.message } : {}) } })
    : await prisma.reviewItem.create({ data: { userId, clipId: clip.id, texts, message: input.message ?? null } });
  if (existing?.status !== 'pending') {
    await notificationService.notify({
      userId,
      kind: 'review',
      data: { clipId: clip.id, clipTitle: clip.title, thumbnailKey: clip.thumbnailKey },
      title: existing ? 'Correção pronta para revisar' : 'Clipe novo para revisar',
      body: clip.title,
      href: `/review?item=${row.id}`,
    });
  }
  return getReview(userId, row.id);
}

export async function updateReview(userId: string, id: string, change: { texts?: ReviewTexts; status?: 'pending' | 'archived' }) {
  const row = await owned(userId, id);
  await prisma.reviewItem.update({
    where: { id },
    data: {
      ...(change.texts ? { texts: mergeTexts(row.texts as ReviewTexts | null, change.texts) as object } : {}),
      ...(change.status ? { status: change.status } : {}),
    },
  });
  return getReview(userId, id);
}

export async function addNote(userId: string, id: string, note: { atSec?: number | null; text: string }) {
  await owned(userId, id);
  const text = note.text.trim();
  if (!text) throw errors.validation('Write what is wrong.');
  await prisma.reviewNote.create({ data: { itemId: id, text: text.slice(0, 2000), atSec: note.atSec ?? null } });
  return getReview(userId, id);
}

export async function deleteNote(userId: string, id: string, noteId: string) {
  await owned(userId, id);
  await prisma.reviewNote.deleteMany({ where: { id: noteId, itemId: id } });
  return getReview(userId, id);
}

/** "Pedir correção": hand the item to Claude with its open notes. */
export async function requestFix(userId: string, id: string) {
  const row = await owned(userId, id);
  if (!row.notes.some((n) => n.status === 'open')) throw errors.validation('Add a note saying what to fix first.');
  await prisma.reviewItem.update({ where: { id }, data: { status: 'fix_requested' } });
  return getReview(userId, id);
}

/**
 * "Aprovar": the edit and its text are good, but the owner leaves the time
 * to Claude. Checked like a post, so scheduling it later cannot fail on
 * something the owner still has to decide.
 */
export async function approveReview(userId: string, id: string) {
  const row = await owned(userId, id);
  if (row.notes.some((n) => n.status === 'open')) throw errors.conflict('This clip still has open notes. Ask for the fix, or delete the notes, before approving.');
  const render = row.clip.renderJobs[0];
  if (render?.status !== 'COMPLETED' || !render.outputKey) throw errors.conflict('The clip is not rendered yet (or its last render failed).');
  await prisma.reviewItem.update({ where: { id }, data: { status: 'approved' } });
  return getReview(userId, id);
}

/**
 * Claude marks notes as dealt with (after re-cutting, reframing, fixing
 * captions and re-rendering). With no open note left, the item goes back to
 * the owner.
 */
export async function resolveNotes(userId: string, id: string, input: { noteIds?: string[]; resolution: string; message?: string | null }) {
  const row = await owned(userId, id);
  const open = row.notes.filter((n) => n.status === 'open' && (!input.noteIds?.length || input.noteIds.includes(n.id)));
  if (input.noteIds?.length && open.length !== input.noteIds.length) throw errors.validation('Some of those notes are not open notes of this item.');
  const left = row.notes.filter((n) => n.status === 'open').length - open.length;
  await prisma.reviewNote.updateMany({
    where: { id: { in: open.map((n) => n.id) } },
    data: { status: 'resolved', resolution: input.resolution.slice(0, 2000), resolvedAt: new Date() },
  });
  await prisma.reviewItem.update({
    where: { id },
    data: { ...(left === 0 ? { status: 'pending' } : {}), ...(input.message !== undefined ? { message: input.message } : {}) },
  });
  return getReview(userId, id);
}

/**
 * Post the reviewed clip with its reviewed text: on the platforms named, or
 * on every platform with a connected account that has no live post of it
 * yet ("Postar em todas").
 */
export async function postFromReview(userId: string, id: string, input: { platforms: Platform[] | 'all'; scheduleAt?: Date | null }) {
  const row = await owned(userId, id);
  if (row.status === 'fix_requested') throw errors.conflict('This clip is waiting for fixes. Post it once the notes are resolved.');
  const render = row.clip.renderJobs[0];
  if (render?.status !== 'COMPLETED' || !render.outputKey) throw errors.conflict('The clip is not rendered yet (or its last render failed).');

  const accounts = await prisma.socialAccount.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
  const posts = await listPosts(userId, { clipId: row.clipId });
  const live = new Set(posts.filter((p) => ACTIVE.includes(p.status)).map((p) => p.platform));
  const wanted =
    input.platforms === 'all' ? PLATFORMS.filter((p) => accounts.some((a) => a.platform === p) && !live.has(p)) : input.platforms;
  if (!wanted.length) throw errors.validation('Nothing left to post: every connected platform already has this clip.');

  const texts = (row.texts as ReviewTexts | null) ?? {};
  const targets: PostTarget[] = wanted.map((p) => {
    const account = accounts.find((a) => a.platform === p);
    if (!account) throw errors.validation(`No ${p} account is connected (Settings > Social posting).`);
    // Items reviewed before Facebook existed have no Facebook text: Instagram's is the same kind of caption.
    const t = texts[p] ?? (p === 'facebook' ? texts.instagram : undefined);
    return {
      accountId: account.id,
      ...(t ? { title: t.title || row.clip.title, caption: t.caption, hashtags: t.hashtags } : winningPost(p, { title: row.clip.title, caption: row.clip.description ?? '', hashtags: row.clip.hashtags }, campaignOf(row.clip.project.name))),
      privacy: p === 'instagram' || p === 'facebook' ? null : (t?.privacy ?? (p === 'youtube' ? 'public' : TIKTOK_PUBLIC)),
      options: { ...(p === 'youtube' && t?.categoryId ? { categoryId: t.categoryId } : {}), ...(t?.poll?.length ? { poll: t.poll } : {}) },
    };
  });
  const created = await createPosts(userId, { clipId: row.clipId, targets, scheduleAt: input.scheduleAt ?? null });
  return { posts: created, item: await getReview(userId, id) };
}
