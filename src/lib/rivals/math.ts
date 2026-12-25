/**
 * What a competitor's public numbers say: which videos beat their own channel,
 * how fast they climb, and what the winners share. Pure and client-safe.
 */
import { engagement, median, patterns, type AnalysedVideo, type Pattern } from '@/lib/analytics';
import type { HistoryDay, Insight, Insights, RatedVideo, Reading, Research, RivalPlatform, RivalVideoRow, TitleCheck } from './types';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Below this many videos a channel has no "usual" yet. */
const MIN_BASE = 4;
/** A video younger than this still climbs, so it does not lower the usual. */
const SETTLED_H = 48;

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const ageHours = (iso: string | null, now: Date) => (iso ? (now.getTime() - Date.parse(iso)) / HOUR : null);

/** The channel's usual video: the median of the settled ones. */
export function usualViews(videos: Array<Pick<RivalVideoRow, 'views' | 'publishedAt'>>, now = new Date()): number | null {
  const known = videos.filter((v): v is typeof v & { views: number } => v.views !== null);
  const settled = known.filter((v) => (ageHours(v.publishedAt, now) ?? Infinity) >= SETTLED_H);
  const base = settled.length >= MIN_BASE ? settled : known;
  return base.length >= MIN_BASE ? median(base.map((v) => v.views)) : null;
}

/** Views an hour over about the last day; for a video without readings yet, since it went out. */
export function viewsPerHour(v: Pick<RivalVideoRow, 'views' | 'publishedAt' | 'reads'>, now = new Date()): number | null {
  const last = v.reads.at(-1);
  if (last) {
    const from = [...v.reads].reverse().find((r) => Date.parse(last.at) - Date.parse(r.at) >= 20 * HOUR) ?? v.reads[0]!;
    const hours = (Date.parse(last.at) - Date.parse(from.at)) / HOUR;
    if (hours >= 3) return r1(Math.max(0, last.views - from.views) / hours);
  }
  const age = ageHours(v.publishedAt, now);
  return v.views !== null && age !== null && age > 0 && age <= 72 ? r1(v.views / Math.max(1, age)) : null;
}

/** The readings with a new one, thinned to what views per hour needs. */
export function addReading(reads: Reading[], views: number | null, now = new Date(), keep = 24): Reading[] {
  if (views === null) return reads;
  const last = reads.at(-1);
  const kept = last && now.getTime() - Date.parse(last.at) < HOUR ? reads.slice(0, -1) : reads;
  return [...kept, { at: now.toISOString(), views }].slice(-keep);
}

export function addDay(history: HistoryDay[], day: HistoryDay, keep = 400): HistoryDay[] {
  return [...history.filter((h) => h.day !== day.day), day].slice(-keep);
}

/** Gained between the first reading inside the window and the last. Null with fewer than two days. */
export function gainedIn(history: HistoryDay[], key: 'followers' | 'views', days: number, now = new Date()): number | null {
  const from = new Date(now.getTime() - days * DAY).toISOString().slice(0, 10);
  const inside = history.filter((h) => h.day >= from && h[key] !== null);
  return inside.length < 2 ? null : inside.at(-1)![key]! - inside[0]![key]!;
}

export function rate(v: RivalVideoRow, usual: number | null, who: { id: string; name: string; platform: RivalPlatform }, now = new Date()): RatedVideo {
  const { reads: _, ...rest } = v;
  return {
    ...rest, rivalId: who.id, rival: who.name, platform: who.platform,
    outlier: usual && v.views !== null ? r2(v.views / usual) : null,
    viewsPerHour: viewsPerHour(v, now),
    engagementPct: engagement({ views: v.views, likes: v.likes, comments: v.comments, shares: v.shares, saves: null }),
  };
}

/** A video worth telling the owner about: new, already well over its channel's usual, and not a handful of views. */
export function tookOff(v: Pick<RatedVideo, 'outlier' | 'views' | 'publishedAt'>, now = new Date()): boolean {
  const age = ageHours(v.publishedAt, now);
  return (v.outlier ?? 0) >= 3 && (v.views ?? 0) >= 5_000 && age !== null && age <= 7 * 24;
}

// --- What the winners share ----------------------------------------------------

export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const STOP = new Set(fold('a o as os um uma uns umas de do da dos das em no na nos nas por pelo pela para pra pro com sem e ou mas que se eu tu ele ela eles elas voce voces nos meu minha seu sua dele dela isso esse essa este esta aquele aquela sobre ao aos ja nao sim foi era ser ter tem tinha vai vou esta estao mais muito so ate quando como porque the of and to in is it for on you this that my shorts short viral fyp foryou reels cortes corte clipe clipes podcast parte part ep').split(' '));

export const titleWords = (title: string) => fold(title.replace(/#[\p{L}\p{N}_]+/gu, ' ').replace(/https?:\S+/g, ' ')).match(/[\p{L}\p{N}]+/gu) ?? [];
/** The words of a title that carry meaning, and pairs of them that stand together. */
export function terms(title: string): string[] {
  const all = titleWords(title);
  const good = (w: string) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w);
  const pairs = all.slice(1).map((w, i) => [all[i]!, w]).filter(([a, b]) => good(a!) && good(b!)).map((p) => p.join(' '));
  return [...new Set([...all.filter(good), ...pairs])];
}

type Measured = Pick<RatedVideo, 'title' | 'outlier'>;
/** Title words that pull above the usual, best first. A word needs two videos to count. */
export function words(videos: Measured[], limit = 12): Insight[] {
  const by = new Map<string, number[]>();
  for (const v of videos) if (v.outlier !== null) for (const t of terms(v.title)) by.set(t, [...(by.get(t) ?? []), v.outlier]);
  return [...by]
    .filter(([, scores]) => scores.length >= 2)
    .map(([label, scores]) => ({ label, videos: scores.length, againstUsual: r2(median(scores)!), weak: scores.length < 5 }))
    .filter((w) => w.againstUsual >= 1.1)
    .sort((a, b) => b.againstUsual * Math.log2(b.videos + 1) - a.againstUsual * Math.log2(a.videos + 1))
    .slice(0, limit);
}

const WEEK: Record<string, string> = { Monday: 'Segunda', Tuesday: 'Terça', Wednesday: 'Quarta', Thursday: 'Quinta', Friday: 'Sexta', Saturday: 'Sábado', Sunday: 'Domingo' };
const inWords = (group: string) => WEEK[group] ?? group.replace(/^under (\d+)/, 'até $1').replace(/^(\d+)(s| words) or more/, '$1$2 ou mais').replace(/(\d+) to (\d+)/, '$1 a $2').replace(/(\d)s\b/, '$1 s').replace(' words', ' palavras');

export function insights(videos: RatedVideo[]): Insights {
  const list: AnalysedVideo[] = videos.map((v) => ({
    // Each channel against its own usual, so a big one does not decide alone.
    platform: v.rivalId, publishedAt: v.publishedAt, durationSec: v.durationSec, hashtags: v.tags, project: null, momentKind: null, hook: v.title.replace(/#\S+/g, '').trim() || null, score: null, metrics: { views: v.views },
  }));
  const by = (p: Pattern, limit = 8): Insight[] => patterns(list, p, 'views').filter((g) => g.against_usual !== null && (p !== 'hashtag' || g.videos > 1)).slice(0, limit)
    .map((g) => ({ label: p === 'hashtag' ? `#${g.group}` : inWords(g.group), videos: g.videos, againstUsual: g.against_usual!, weak: g.weak }));
  return { videos: videos.length, hours: by('hour'), weekdays: by('weekday', 7), durations: by('duration'), titleLengths: by('hook_length'), hashtags: by('hashtag', 12), words: words(videos) };
}

// --- Titles ----------------------------------------------------------------------

const CUES = /\?|\b(por ?que|o que|quem|como|quando|onde|qual|quanto|nunca|unico|unica|segredo|verdade|motivo|diferenca|revelou|contou|respondeu|confessou|descobriu|disse|falou|explica|mostrou|reagiu)\b/;
const EMPTY_START = /^(entao|bom|ai|tipo|olha|gente|video|corte|podcast|assista|veja|parte)\b/;

/** A title against what works: rules, plus the words winning on the followed channels now. Not a forecast. */
export function checkTitle(title: string, winning: Insight[] = []): TitleCheck {
  const clean = title.replace(/#\S+/g, '').trim();
  const all = titleWords(clean);
  const flat = fold(clean);
  const shout = clean.length > 12 && clean === clean.toUpperCase();
  // In capitals every word looks like a name.
  const name = !shout && clean.split(/\s+/).slice(1).some((w) => /^\p{Lu}\p{Ll}/u.test(w));
  const mine = new Set(terms(clean));
  const hits = winning.filter((w) => w.againstUsual >= 1.2 && mine.has(w.label)).map((w) => w.label);
  const check = (ok: boolean, of: number, yes: string, no: string, part = ok ? of : 0) => ({ ok, points: part, of, text: ok ? yes : no });
  const checks = [
    check(all.length >= 5 && all.length <= 12, 20, `${all.length} palavras: cabe na tela`, all.length < 5 ? 'Curto demais: use de 5 a 12 palavras' : 'Longo demais: use de 5 a 12 palavras', all.length >= 4 && all.length <= 14 ? (all.length >= 5 && all.length <= 12 ? 20 : 10) : 0),
    check(clean.length > 0 && clean.length <= 70, 10, 'Não é cortado no celular', 'Passa de 70 letras: o fim some no celular'),
    check(CUES.test(flat), 25, 'Abre uma pergunta na cabeça de quem lê', 'Falta curiosidade: um "por que", um "o que", um verbo forte'),
    check(name || /\d/.test(clean), 15, 'Tem nome ou número', shout ? 'Em maiúsculas não dá para ver um nome; um número também ajuda' : 'Diga quem ou quanto: um nome conhecido ou um número'),
    check(all.length > 0 && !EMPTY_START.test(flat), 10, 'Começa pelo que importa', 'Começa com palavra vazia'),
    check(!/!!|\?\?|\p{Extended_Pictographic}.*\p{Extended_Pictographic}/u.test(clean), 5, 'Sem exagero', 'Tire o excesso de !, ? ou emoji'),
    check(hits.length > 0, 15, `Usa o que está dando certo lá fora: ${hits.slice(0, 3).join(', ')}`, winning.length ? 'Não usa nenhuma palavra em alta nos concorrentes' : 'Siga concorrentes para comparar com as palavras em alta'),
  ];
  return { title, score: checks.reduce((s, c) => s + c.points, 0), checks };
}

// --- A subject on YouTube ----------------------------------------------------------

type Found = Research['videos'][number];
const scale = (n: number, low: number, high: number) => Math.round(Math.max(0, Math.min(1, (Math.log10(Math.max(1, n)) - Math.log10(low)) / (Math.log10(high) - Math.log10(low)))) * 100);

/** How wanted a subject is, how strong the channels on it are, and how much room is left. */
export function weigh(videos: Found[]) {
  const perDay = median(videos.map((v) => v.viewsPerDay));
  const sized = videos.filter((v) => v.subscribers !== null);
  const small = sized.filter((v) => v.subscribers! < 100_000).length;
  const demand = perDay === null ? 0 : scale(perDay, 100, 100_000);
  const competition = sized.length ? Math.round(Math.min(100, (1 - small / sized.length) * 70 + (scale(median(sized.map((v) => v.subscribers!))!, 1_000, 5_000_000) * 30) / 100)) : 0;
  return { demand, competition, opportunity: videos.length ? Math.round(demand * 0.6 + (100 - competition) * 0.4) : 0, medianViewsPerDay: perDay === null ? null : Math.round(perDay), smallChannels: small };
}
