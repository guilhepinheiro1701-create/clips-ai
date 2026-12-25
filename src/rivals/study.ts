/**
 * Studying competitors in depth, mostly for Claude over MCP: one video of
 * anybody's (numbers, words, comments, cover), channels on a subject, and
 * where the owner's own footage already talks about what is winning.
 */
import 'server-only';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Prisma } from '@prisma/client';
import sharp from 'sharp';
import { heat } from '@/lib/analytics';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';
import { linkKey } from '@/lib/metrics';
import { fold, rate, terms, usualViews } from '@/lib/rivals/math';
import type { RatedVideo, RivalVideoRow } from '@/lib/rivals/types';
import { fetchRemoteMetadata, runYtDlp } from '@/video/ytdlp';
import { count } from '@/social/insights/types';
import { isoSeconds } from '@/social/insights/youtube';
import { fetchPicture, readRival, subscribers, tagsIn, yt, ytChannels, ytThumb, ytVideos } from './read';
import { loginFor, rivalReport } from './service';

const tried = async <T>(work: () => Promise<T>): Promise<T> => {
  try { return await work(); } catch (err) { throw errors.validation((err as Error).message); }
};
async function youtubeLogin(userId: string) {
  const login = await tried(() => loginFor(userId, 'youtube'));
  if (!login) throw errors.validation('Conecte a sua conta do YouTube em Ajustes.');
  return login;
}

// --- One video -------------------------------------------------------------------

/** A video's own numbers and its channel's usual. YouTube: anybody's. Elsewhere: one of a followed channel. */
export async function studyVideo(userId: string, link: string) {
  const key = linkKey(link) ?? '';
  const [platform, id] = [key.split(':')[0], key.split(':')[1] ?? ''];
  const kept = await prisma.rivalVideo.findFirst({ where: { rival: { userId }, OR: [...(id ? [{ videoId: id }] : []), { url: { contains: id || link } }] }, include: { rival: { include: { videos: { orderBy: { publishedAt: 'desc' }, take: 50 } } } } });
  const reads = kept?.reads ?? [];
  if (platform !== 'youtube') {
    if (!kept) throw errors.validation('Fora do YouTube, só dá para estudar vídeos de um concorrente que você segue. Siga o canal primeiro.');
    const row = (v: typeof kept.rival.videos[number]): RivalVideoRow => ({ ...v, publishedAt: v.publishedAt?.toISOString() ?? null, reads: (v.reads ?? []) as unknown as RivalVideoRow['reads'] });
    const usual = usualViews(kept.rival.videos.map(row));
    const { videoId, url, title, tags, thumbnailUrl, publishedAt, durationSec, views, likes, comments, shares } = row(kept);
    const video = rate({ videoId, url, title, tags, thumbnailUrl, publishedAt, durationSec, views, likes, comments, shares, reads: row(kept).reads }, usual, { id: kept.rivalId, name: kept.rival.name, platform: kept.rival.platform as RatedVideo['platform'] });
    return { video, channel: { name: kept.rival.name, followers: kept.rival.followers, usualViews: usual }, description: null, hiddenTags: [], readings: reads };
  }
  const login = await youtubeLogin(userId);
  return tried(async () => {
    const [v] = await ytVideos(login.tokens, [id]);
    if (!v) throw new Error('O YouTube não achou esse vídeo.');
    const { channel, videos } = await readRival('youtube', v.snippet?.channelId ?? '', login);
    const usual = usualViews(videos.map((x) => ({ ...x, reads: [] })));
    const base = { videoId: v.id, url: `https://www.youtube.com/watch?v=${v.id}`, title: v.snippet?.title ?? '', tags: tagsIn(`${v.snippet?.title ?? ''} ${v.snippet?.description ?? ''}`), thumbnailUrl: ytThumb(v.snippet?.thumbnails), publishedAt: v.snippet?.publishedAt ?? null, durationSec: isoSeconds(v.contentDetails?.duration), views: count(v.statistics?.viewCount), likes: count(v.statistics?.likeCount), comments: count(v.statistics?.commentCount), shares: null };
    return {
      video: rate({ ...base, reads: reads as unknown as RivalVideoRow['reads'] }, usual, { id: kept?.rivalId ?? channel.externalId, name: channel.name, platform: 'youtube' }),
      channel: { name: channel.name, followers: channel.followers, usualViews: usual },
      description: v.snippet?.description?.slice(0, 3000) ?? null, hiddenTags: v.snippet?.tags ?? [], readings: reads,
    };
  });
}

/** The lines of a caption file, YouTube's json3 or WebVTT, without the repeats of rolling captions. */
export function captionLines(text: string, ext: string): Array<{ at: number; text: string }> {
  const lines: Array<{ at: number; text: string }> = [];
  const add = (at: number, words: string) => {
    const t = words.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (t && lines.at(-1)?.text !== t) lines.push({ at: Math.round(at * 10) / 10, text: t });
  };
  if (ext === 'json3') {
    const events = (JSON.parse(text) as { events?: Array<{ tStartMs?: number; segs?: Array<{ utf8?: string }> }> }).events ?? [];
    for (const e of events) add((e.tStartMs ?? 0) / 1000, (e.segs ?? []).map((s) => s.utf8 ?? '').join(''));
    return lines;
  }
  for (const block of text.replace(/\r/g, '').split(/\n\n+/)) {
    const m = block.match(/(?:(\d+):)?(\d+):(\d+)[.,](\d+)\s*-->.*\n([\s\S]+)/);
    if (m) add(Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(`${m[3]}.${m[4]}`), m[5]!);
  }
  return lines;
}

/** What is said in anybody's video, from the captions the platform made. */
export async function rivalTranscript(link: string) {
  const dir = await mkdtemp(path.join(tmpdir(), 'rival-'));
  try {
    for (const langs of ['pt-orig,pt,pt-BR,por-BR', 'en-orig,en,es-orig,es']) {
      await tried(() => runYtDlp(link, ['--skip-download', '--write-subs', '--write-auto-subs', '--sub-langs', langs, '--sub-format', 'json3/vtt/best', '-o', path.join(dir, 'v.%(ext)s')], { timeoutMs: 90_000 }));
      const files = (await readdir(dir)).filter((f) => /\.(json3|vtt)$/.test(f));
      const file = files.find((f) => f.includes('-orig.')) ?? files[0];
      if (!file) continue;
      const [, language, ext] = file.match(/^v\.(.+)\.(\w+)$/) ?? [];
      const lines = captionLines(await readFile(path.join(dir, file), 'utf8'), ext ?? 'vtt');
      if (lines.length) return { language, first_line: lines[0]!.text, last_line: lines.at(-1)!.text, words: lines.reduce((s, l) => s + l.text.split(' ').length, 0), lines };
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  throw errors.validation('Esse vídeo não tem legenda pública. Crie um projeto com o link para o ClipForge transcrever.');
}

/** The top comments of a public video. */
export async function rivalComments(link: string, limit: number) {
  const info = await tried(() => fetchRemoteMetadata(link, { args: ['--write-comments', '--extractor-args', `youtube:max_comments=${limit},${limit},0,0;comment_sort=top`] }));
  const list = Array.isArray(info.comments) ? (info.comments as Array<Record<string, unknown>>) : [];
  return { title: String(info.title ?? ''), total: list.length < limit || (count(info.comment_count) ?? 0) > list.length ? count(info.comment_count) : null, comments: list.slice(0, limit).map((c) => ({ text: String(c.text ?? '').slice(0, 600), likes: count(c.like_count) })).sort((a, b) => (b.likes ?? 0) - (a.likes ?? 0)) };
}

/** The covers of the best videos, for a model to look at. */
export async function rivalCovers(userId: string, o: { days: number; rivalId?: string; limit: number }) {
  const best = (await rivalReport(userId, o.days)).videos.filter((v) => !o.rivalId || v.rivalId === o.rivalId).slice(0, o.limit);
  const seen = await Promise.all(best.map(async (v) => {
    const row = await prisma.rivalVideo.findFirst({ where: { rivalId: v.rivalId, videoId: v.videoId }, select: { thumbnailUrl: true } });
    const file = await fetchPicture(row?.thumbnailUrl ?? null);
    const image = file && (await sharp(file.body).resize(512, 512, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer().catch(() => null));
    return image && { image: image.toString('base64'), about: { title: v.title, rival: v.rival, url: v.url, views: v.views, outlier: v.outlier } };
  }));
  const shown = seen.filter((x): x is NonNullable<typeof x> => Boolean(x));
  return { covers: shown.map((x) => x.about), images: shown.map((x) => x.image) };
}

// --- Finding and comparing ---------------------------------------------------------

/** Channels on a subject. A search costs 100 of the day's 10,000 YouTube units. */
export async function findChannels(userId: string, query: string) {
  const login = await youtubeLogin(userId);
  return tried(async () => {
    const found = await yt<{ items?: Array<{ id?: { channelId?: string } }> }>(login.tokens, 'search', { part: 'snippet', type: 'channel', q: query, maxResults: 25, regionCode: 'BR', relevanceLanguage: 'pt' });
    const ids = (found.items ?? []).flatMap((i) => i.id?.channelId ?? []);
    const channels = ids.length ? await ytChannels(login.tokens, { id: ids.join(',') }) : [];
    const mine = new Set((await prisma.rival.findMany({ where: { userId, platform: 'youtube' }, select: { externalId: true } })).map((r) => r.externalId));
    return {
      channels: channels.map((c) => {
        const views = count(c.statistics?.viewCount);
        const videos = count(c.statistics?.videoCount);
        return { url: `https://www.youtube.com/channel/${c.id}`, name: c.snippet?.title ?? '', subscribers: subscribers(c), videos, views, viewsPerVideo: views !== null && videos ? Math.round(views / videos) : null, followed: mine.has(c.id) };
      }).sort((a, b) => (b.viewsPerVideo ?? 0) - (a.viewsPerVideo ?? 0)),
    };
  });
}

/** Which weekday and time the followed channels' videos do best, each against its own channel. */
export async function rivalHeat(userId: string, days: number) {
  const { videos } = await rivalReport(userId, days);
  return heat(videos.map((v) => ({ platform: v.rivalId, publishedAt: v.publishedAt, durationSec: v.durationSec, hashtags: [], project: null, momentKind: null, hook: null, score: null, metrics: { views: v.views } })), 'views');
}

export interface Moment { project_id: string; project: string; start_sec: number; end_sec: number; text: string; words: string[]; already_clipped: boolean }

const WINDOW = 45;
/** Said in more lines than this, a word is everyday talk. */
const COMMON = 60;
/** Where the owner's own transcripts talk about something: the densest passages, best first. */
export async function findMoments(userId: string, words: string[], limit = 10, o: { min?: number } = {}): Promise<Moment[]> {
  const wanted = [...new Set(words.map(fold).map((w) => w.replace(/[^\p{L}\p{N} ]/gu, '').trim()).filter((w) => w.length > 2))].slice(0, 16);
  if (!wanted.length) return [];
  const flat = Prisma.sql`translate(lower(s."text"), 'áàâãäéêèíîóôõöúüç', 'aaaaaeeeiioooouuc')`;
  const rows = await prisma.$queryRaw<Array<{ projectId: string; project: string; start: number; end: number; text: string }>>`
    SELECT v."projectId", p."name" AS project, s."start", s."end", s."text"
    FROM "TranscriptSegment" s JOIN "Transcript" t ON t."id" = s."transcriptId" JOIN "Video" v ON v."id" = t."videoId" JOIN "Project" p ON p."id" = v."projectId"
    WHERE p."userId" = ${userId} AND ${flat} ~ ${`\\m(${wanted.join('|')})(s|es)?\\M`}
    ORDER BY v."projectId", s."start" LIMIT 20000`;
  // Whole words: "rei" is not in "treino", nor "cris" in "Cristiano".
  const forms = wanted.map((w) => ({ w, re: new RegExp(`(^|[^\\p{L}\\p{N}])${w}(s|es)?($|[^\\p{L}\\p{N}])`, 'u') }));
  // A word said all the time tells little about the subject; a rare one, or a phrase, tells a lot.
  const said = rows.map((r) => fold(r.text));
  const worth = new Map(forms.map(({ w, re }) => { const n = said.filter((t) => re.test(t)).length; return [w, w.includes(' ') ? 20 : n <= COMMON ? 10 : 3]; }));
  const found: Array<Moment & { weight: number }> = [];
  for (let i = 0; i < rows.length; i++) {
    const from = rows[i]!;
    const near = [from];
    while (i + 1 < rows.length && rows[i + 1]!.projectId === from.projectId && rows[i + 1]!.start - from.start <= WINDOW) near.push(rows[++i]!);
    const words = near.map((r) => r.text).join(' … ');
    const flatWords = fold(words);
    const hits = forms.filter(({ re }) => re.test(flatWords)).map(({ w }) => w);
    if (hits.length) found.push({ project_id: from.projectId, project: from.project, start_sec: Math.floor(from.start), end_sec: Math.ceil(near.at(-1)!.end), text: words.slice(0, 400), words: hits, already_clipped: false, weight: hits.reduce((s, w) => s + worth.get(w)!, 0) + Math.min(9, near.length) / 10 });
  }
  // The same recording can be in two projects.
  const texts = new Set<string>();
  const best = found.sort((a, b) => b.weight - a.weight).filter((m) => (o.min ?? 0) <= m.weight && !texts.has(fold(m.text)) && texts.add(fold(m.text))).slice(0, limit);
  const clips = best.length ? await prisma.clip.findMany({ where: { projectId: { in: [...new Set(best.map((m) => m.project_id))] } }, select: { projectId: true, start: true, end: true } }) : [];
  return best.map(({ weight: _, ...m }) => ({ ...m, already_clipped: clips.some((c) => c.projectId === m.project_id && c.start < m.end_sec && c.end > m.start_sec) }));
}

/** Everything needed to decide what to clip next, in one answer. */
export async function rivalBrief(userId: string, days: number) {
  const r = await rivalReport(userId, days);
  const hot = r.videos.filter((v) => (v.outlier ?? 0) >= 1.5).slice(0, 12);
  const ideas = [];
  for (const v of hot) {
    // One word alone is a coincidence, and so are everyday words. Two rare words close together, or a phrase of the title, are the same subject.
    const moments = await findMoments(userId, terms(v.title), 4, { min: 20 });
    ideas.push({ title: v.title, rival: v.rival, platform: v.platform, url: v.url, views: v.views, outlier: v.outlier, viewsPerHour: v.viewsPerHour, publishedAt: v.publishedAt, durationSec: v.durationSec, my_moments: moments });
  }
  const top = <T>(list: T[], n = 4) => list.slice(0, n);
  return {
    days, winning_now: ideas, gaps: r.gaps,
    climbing: [...r.videos].filter((v) => v.viewsPerHour).sort((a, b) => b.viewsPerHour! - a.viewsPerHour!).slice(0, 5).map((v) => ({ title: v.title, rival: v.rival, url: v.url, viewsPerHour: v.viewsPerHour, outlier: v.outlier })),
    patterns: { hours: top(r.insights.hours), weekdays: top(r.insights.weekdays, 3), durations: top(r.insights.durations), titleLengths: top(r.insights.titleLengths), hashtags: top(r.insights.hashtags, 8), words: top(r.insights.words, 10) },
    owner: r.mine, rivals: r.rivals.map((c) => ({ id: c.id, name: c.name, platform: c.platform, posts: c.posts, postsPerWeek: c.postsPerWeek, usualViews: c.usualViews, followersGained: c.followersGained, error: c.error })),
  };
}
