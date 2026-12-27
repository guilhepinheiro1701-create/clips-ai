/**
 * What a tool found, twice: a card for the owner to look at, and a short text
 * for the model to read. Both come from the same result, so what is drawn is
 * always what was measured.
 */
import { brl, compact, count, whole } from '@/lib/words';
import type { Card, ListItem, Unit } from '@/lib/agent/cards';
import { bandWord } from './study';

type Json = any; // The results of seventy tools, read defensively.
const NETWORK: Record<string, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', kwai: 'Kwai' };
export const network = (p: unknown) => NETWORK[String(p)] ?? String(p ?? '');
const list = (v: unknown): Json[] => (Array.isArray(v) ? v : []);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export const TZ = 'America/Sao_Paulo';
export const when = (iso: unknown) => {
  const d = new Date(String(iso ?? ''));
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '');
};

const METRIC: Record<string, [string, Unit]> = {
  views: ['Views', 'whole'], reach: ['Alcance', 'whole'], likes: ['Curtidas', 'whole'], comments: ['Comentários', 'whole'], shares: ['Envios', 'whole'], saves: ['Salvamentos', 'whole'], reposts: ['Reposts', 'whole'], follows: ['Seguidores ganhos', 'whole'],
  engagement_pct: ['Engajamento', 'pct'], avg_watch_pct: ['Assistido', 'pct'], skip_rate_pct: ['Pularam', 'pct'], avg_watch_sec: ['Tempo médio', 'sec'], watch_time_sec: ['Tempo assistido', 'sec'], views_last_24h: ['Views em 24 h', 'whole'], views_last_7d: ['Views em 7 dias', 'whole'],
};
const said = (n: number, unit: Unit) => (unit === 'pct' ? `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : unit === 'sec' ? `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s` : compact(n));
const STOPPED = { not_shown: 'a rede quase não mostrou', opening: 'parou nos primeiros 5 segundos', middle: 'começo bom, cansou no meio', spread: 'espalhou' };
const TRAIT: Record<string, string> = { platform: 'rede', hour: 'hora do post', weekday: 'dia da semana', duration: 'duração', hashtag: 'hashtag', project: 'vídeo de origem', moment_kind: 'tipo de momento', score: 'nota da IA', hook_length: 'tamanho do gancho' };
const POST_STATUS: Record<string, string> = { published: 'publicado', scheduled: 'agendado', failed: 'falhou', processing: 'enviando', queued: 'na fila', cancelled: 'cancelado' };

const CARDS: Record<string, (r: Json, args: Json) => Card[]> = {
  get_metrics: (r) => [
    { type: 'figures', title: `Últimos ${r.days} dias`, items: [
      { label: 'Views', value: compact(r.total ?? 0), ...(isNum(r.previous) && r.previous > 0 ? { note: `${r.total >= r.previous ? '+' : ''}${whole(((r.total - r.previous) / r.previous) * 100)}% que antes` } : {}) },
      { label: 'Por dia', value: compact(r.perDay ?? 0) },
      { label: 'Posts', value: whole(r.posts ?? 0) },
      ...(isNum(r.viewsPerPost) ? [{ label: 'Por post', value: compact(r.viewsPerPost) }] : []),
    ] },
    ...(isNum(r.previous) && r.previous > 0 ? [{ type: 'change' as const, title: `Estes ${r.days} dias e os ${r.days} antes`, unit: 'whole' as const, items: [{ name: 'Views', before: r.previous, now: r.total ?? 0 }] }] : []),
    ...(list(r.daily).length > 2 ? [{ type: 'line' as const, title: 'Views por dia', unit: 'whole' as const, points: list(r.daily).map((d) => ({ date: d.date, value: d.views })) }] : []),
    ...(list(r.byChannel).filter((c) => c.views).length > 1 ? [{ type: 'share' as const, title: 'Views por rede', unit: 'whole' as const, items: list(r.byChannel).filter((c) => c.views).map((c) => ({ name: network(c.platform), value: c.views })) }] : []),
  ],
  get_dashboard: (r) => [{ type: 'figures', title: 'Agora', items: [
    { label: 'Na revisão', value: whole(r.review?.pending ?? 0) }, { label: 'Agendados', value: whole(r.posts?.scheduled ?? 0) }, { label: 'Falharam', value: whole(r.posts?.failed ?? 0) }, { label: 'Processando', value: whole(r.stats?.processing ?? 0) },
  ] }],
  list_top_videos: (r) => videos('Mais vistos', list(r).map((v) => ({ ...v, metrics: { views: v.views }, published_at: v.postedAt })), 'views'),
  list_video_analytics: (r, a) => {
    const sort = METRIC[a.sort] ? a.sort : 'views';
    return videos(METRIC[a.sort] ? `Por ${METRIC[a.sort]![0].toLowerCase()}` : a.sort === 'against_usual' ? 'Contra o normal da rede' : 'Vídeos recentes', list(r.videos), sort, a.sort === 'against_usual');
  },
  get_video_analytics: (r) => {
    const m = r.metrics ?? {};
    const curve = list(r.retention?.curve).filter((p) => isNum(p.watching_pct));
    return [
      { type: 'figures', title: String(r.title ?? 'Vídeo').slice(0, 80), items: Object.entries(METRIC).filter(([k]) => isNum(m[k]) && k !== 'watch_time_sec').slice(0, 8).map(([k, [label, unit]]) => ({ label, value: said(m[k], unit), ...(isNum(r.usual_on_this_platform?.[k]) ? { note: `normal ${said(r.usual_on_this_platform[k], unit)}` } : {}) })) },
      ...(curve.length > 4 ? [{ type: 'line' as const, title: 'Quem ainda assiste, por segundo', unit: 'pct' as const, points: curve.map((p) => ({ date: `${p.at_sec ?? p.sec ?? 0}s`, value: p.watching_pct })) }] : []),
    ];
  },
  compare_video_groups: (r) => {
    const groups = list(r.groups).slice(0, 8);
    const unit = METRIC[r.metric]?.[1] ?? 'whole';
    return groups.length < 2 ? [] : [{ type: 'bars', title: `${METRIC[r.metric]?.[0] ?? r.metric} por ${TRAIT[r.by] ?? r.by} (mediana)`, unit, items: groups.map((g) => ({ name: r.by === 'platform' ? network(g.group) : bandWord(g.group), value: g.median, note: count(g.videos, 'vídeo') })) }];
  },
  get_channel_analytics: (r) => {
    const rows = list(r).filter((c) => isNum(c.followers) || isNum(c.totals?.followers) || isNum(c.totals?.views)).map((c) => ({ label: network(c.platform), value: compact(c.followers ?? c.totals?.followers ?? c.totals.views), note: isNum(c.followers ?? c.totals?.followers) ? 'seguidores' : 'views' }));
    return rows.length ? [{ type: 'figures', title: 'Contas', items: rows }] : [];
  },
  get_posting_heatmap: (r) => (list(r.grid).some((g) => list(g.values).some(isNum)) ? [{ type: 'heat', title: 'Quando os posts rendem mais (1 é o normal)', columns: list(r.slots).map((s) => String(s).replace(/^(\d+)h-(\d+)h$/, '$1h às $2h')), items: list(r.grid).map((g) => ({ name: bandWord(g.weekday), values: g.values })), note: `${count(r.videos, 'vídeo')} medidos. Célula com menos de 5 é só uma pista.` }] : []),
  get_posting_mode: (r) => [
    { type: 'figures', title: `Modo ${MODE_NAME[r.settings?.mode] ?? 'Manual'}`, items: [{ label: 'Horários por dia', value: whole(list(r.settings?.times).length), note: list(r.settings?.times).join(', ') }, { label: 'Na fila do modo', value: whole(list(r.next).length) }, { label: 'Clipes esperando vaga', value: whole(r.waiting ?? 0) }, { label: 'Para aprovar', value: whole(r.review?.pending ?? 0) }] },
    ...calendar('Próximos do modo', list(r.next).map((p) => ({ at: p.at, title: p.title, platform: p.platform }))),
  ],
  list_rival_videos: (r) => rows('O que emplacou lá fora', list(r.videos).map((v) => ({ title: v.title, detail: [v.rival, network(v.platform)].join(' · '), value: isNum(v.outlier) ? `${said(v.outlier, 'whole')}x o normal` : undefined, href: v.url }))),
  list_rivals: (r) => rows('Concorrentes', list(r.rivals).map((c) => ({ title: c.name, detail: network(c.platform), value: isNum(c.usualViews) ? `${compact(c.usualViews)} por vídeo` : undefined, href: `/rivals?rival=${c.id}` }))),
  compare_titles: (r) => rows('Títulos, o melhor primeiro', list(r.titles).map((t) => ({ title: t.title, detail: list(t.checks).find((c) => !c.ok)?.text, value: `nota ${t.score}` }))),
  search_my_transcripts: (r) => rows('Nos seus vídeos', list(r.moments).map((m) => ({ title: m.text, detail: m.project, value: `${Math.floor(m.start_sec / 60)}:${String(m.start_sec % 60).padStart(2, '0')}`, href: `/projects/${m.project_id}` }))),
  list_posts: (r, a) => (a.status === 'scheduled' && list(r).length ? calendar('Agendados', list(r).map((p) => ({ at: p.scheduled_at, title: p.title || p.caption || 'Sem título', platform: p.platform }))) : rows('Posts', list(r).map((p) => ({ title: p.title || p.caption || 'Sem título', detail: `${network(p.platform)} · ${POST_STATUS[p.status] ?? p.status} ${when(p.published_at ?? p.scheduled_at)}`, value: isNum(p.views) ? compact(p.views) : undefined, href: p.url ?? `/clips/${p.clip_id}`, platform: p.platform, clip: p.clip_id })))),
  list_clips: (r) => rows('Clipes', list(r).map((c) => ({ title: c.title, detail: isNum(c.end) && isNum(c.start) ? `${whole(c.end - c.start)} s` : undefined, value: isNum(c.score) ? `nota ${whole(c.score)}` : undefined, href: `/clips/${c.id}`, clip: c.id }))),
  list_projects: (r) => rows('Projetos', list(r).map((p) => ({ title: p.name, href: `/projects/${p.id}` }))),
  list_review_items: (r) => rows('Na revisão', list(r).map((i) => ({ title: i.clip_title ?? 'Clipe', detail: list(i.open_notes).length ? count(list(i.open_notes).length, 'ajuste pedido', 'ajustes pedidos') : undefined, href: '/review', clip: i.clip_id }))),
  viewx_overview: (r) => [{ type: 'figures', title: 'Viewx', items: [
    ...(isNum(r.balance?.available) ? [{ label: 'Disponível', value: brl(r.balance.available) }] : []), ...(isNum(r.views_last_7_days) ? [{ label: 'Views em 7 dias', value: compact(r.views_last_7_days) }] : []),
    ...list(r.positions).slice(0, 4).map((p) => ({ label: campaign(p.campaign), value: `${p.position}º`, note: `${brl(p.prize_now ?? 0)} · ${count(p.days_left ?? 0, 'dia')}` })),
  ] }],
  viewx_advice: (r) => rows('Campanhas, a melhor primeiro', list(r.campaigns).map((c) => ({ title: campaign(c.name), detail: `${({ join: 'Vale entrar', stay: 'Fique', leave: 'Vale sair', skip: 'Ignore' } as Record<string, string>)[c.verdict] ?? c.verdict} · ${(c.daysLeft ?? 0) <= 1 ? 'último dia' : `faltam ${c.daysLeft} dias`}`, value: brl(c.expected ?? 0), image: c.image ?? undefined, href: '/viewx' }))),
  viewx_forecast: (r) => [
    { type: 'figures', title: `Previsão de ${r.window?.days ?? 30} dias`, items: [{ label: 'Views', value: compact(r.views_total?.base ?? 0), note: range(r.views_total, compact) }, { label: 'Receita', value: brl(r.revenue?.base ?? 0), note: range(r.revenue, brl) }, { label: 'Lucro', value: brl(r.profit?.base ?? 0), note: range(r.profit, brl) }] },
    ...(list(r.daily_views).length > 2 ? [{ type: 'line' as const, title: 'Views por dia, previstas', unit: 'whole' as const, points: list(r.daily_views).map((d) => ({ date: d.date, value: d.views ?? d.base })) }] : []),
  ],
  viewx_simulate: (r) => [{ type: 'figures', title: `Com ${compact(r.viewsPerDay ?? 0)} views por dia`, items: [{ label: `Views em ${r.days} dias`, value: compact(r.totalViews ?? 0) }, { label: 'Ganho', value: brl(r.earnings ?? 0) }, ...list(r.campaigns).slice(0, 3).filter((c) => c.position).map((c) => ({ label: campaign(c.name), value: `${c.position}º`, note: brl(c.prize ?? 0) }))] }],
  viewx_best_split: (r) => (list(r.parts).length ? [{ type: 'list', title: `Com ${compact(r.viewsPerDay ?? 0)} views por dia: ${brl(r.earnings ?? 0)}`, items: list(r.parts).slice(0, 8).map((p) => ({ title: campaign(p.name), detail: p.share > 0 ? `${whole(p.share * 100)}% · ${compact(p.viewsPerDay ?? 0)} por dia${p.joined ? '' : ' · entrar'}` : 'garantido sem views novas', value: brl(p.prize ?? 0), href: '/viewx' })) }] : []),
  viewx_clipper: (r, a) => {
    const person = (p: Json, i: number) => ({ place: i + 1, name: p.mine ? 'Você' : `@${p.username}`, value: `+${compact(p.viewsGained ?? 0)}`, note: `${brl(p.prizesNow ?? 0)} em prêmios hoje`, ...(p.image ? { image: p.image } : {}), ...(p.mine ? { mine: true } : {}) });
    const t = r.clipper;
    if (t && r.me && !t.mine) {
      const row = (label: string, k: string, say: (n: number) => string) => ({ label, a: say(r.me[k] ?? 0), b: say(t[k] ?? 0), ...((r.me[k] ?? 0) !== (t[k] ?? 0) ? { better: (r.me[k] ?? 0) > (t[k] ?? 0) ? ('a' as const) : ('b' as const) } : {}) });
      return [{ type: 'versus', title: `Você e @${t.username}, ${r.days} dias`, sides: ['Você', `@${t.username}`], items: [row('Views ganhas', 'viewsGained', compact), row('Por dia', 'perDay', compact), row('Total agora', 'totalViews', compact), row('Prêmios hoje', 'prizesNow', brl)] }];
    }
    const everyone = t ? [t] : a.username ? [] : list(r.clippers).slice(0, 8);
    return everyone.length ? [{ type: 'people', title: `Quem mais ganhou views em ${r.days} dias, em todas`, items: everyone.map(person) }] : [];
  },
  viewx_gains: (r) => list(r.campaigns).slice(0, 2).map((c) => ({ type: 'people' as const, title: `Quem mais ganhou views em ${c.days} dias: ${campaign(c.name)}`, items: list(c.rows).slice(0, 6).map((p, i) => ({ place: i + 1, name: p.mine ? 'Você' : String(p.username), value: `+${compact(p.gained ?? 0)}`, note: `${compact(p.totalViews ?? 0)} no total`, ...(p.avatar ? { image: p.avatar } : {}), ...(p.mine ? { mine: true } : {}) })) })).filter((c) => c.items.length > 1),
  viewx_campaigns: (r) => table('Campanhas', ['Campanha', 'Prêmio', 'Termina', 'Você'], list(r).slice(0, 10).map((c) => [campaign(c.name), list(c.prizes).length ? brl(Math.max(...list(c.prizes).map((p) => p.amount ?? 0))) : c.cpm ? `${brl(c.cpm.payRate, true)}/mil` : '', when(c.end).slice(0, 5), c.joined ? 'dentro' : 'fora'])),
  viewx_campaign_ranking: (r) => {
    const mine = (p: Json) => r.me && (p.userId ? p.userId === r.me.userId : p.username === r.me.username);
    const top = list(r.rows).slice(0, 8);
    const all = r.me && !top.some(mine) ? [...top, r.me] : top;
    return all.length ? [{ type: 'people', title: `Ranking: ${campaign(r.campaign?.name)}`, items: all.map((p) => ({ place: p.position, name: mine(p) ? 'Você' : String(p.username), value: compact(p.totalViews ?? 0), ...(isNum(p.postCount) ? { note: count(p.postCount, 'post') } : {}), ...(p.avatar ? { image: p.avatar } : {}), ...(mine(p) ? { mine: true } : {}) })) }] : [];
  },
  viewx_goals: (r) => (list(r.progress).length ? [{ type: 'progress', title: 'Metas', items: list(r.progress).map((p) => ({ label: p.label, value: Math.max(0, Math.min(1, p.progress ?? 0)), note: p.note })) }] : []),
};
const MODE_NAME: Record<string, string> = { manual: 'Manual', approved: 'Regrado', free: 'Sem leis' };
/** "Campeonato de Cortes - Lumo" is Lumo everywhere but on Viewx. */
const campaign = (name: unknown) => { const s = String(name ?? ''); return s.split(' - ').slice(1).join(' - ').trim() || s; };
const dayOf = (iso: unknown) => new Date(String(iso)).toLocaleDateString('sv-SE', { timeZone: TZ });
/** The next seven days that have something, each with its posts in order. The same clip on several networks is one line. */
function calendar(title: string, posts: Array<{ at: unknown; title: string; platform: string }>): Card[] {
  const days = new Map<string, Map<string, { time: string; title: string; platform: string }>>();
  for (const p of posts.filter((x) => x.at).sort((a, b) => String(a.at).localeCompare(String(b.at)))) {
    const date = dayOf(p.at);
    const time = when(p.at).slice(-5);
    const day = days.get(date) ?? days.set(date, new Map()).get(date)!;
    const same = day.get(`${time} ${p.title}`);
    day.set(`${time} ${p.title}`, { time, title: p.title, platform: same ? `${same.platform},${p.platform}` : p.platform });
  }
  return days.size ? [{ type: 'calendar', title, items: [...days].slice(0, 7).map(([date, m]) => ({ date, posts: [...m.values()].slice(0, 8) })) }] : [];
}
const range = (v: Json, say: (n: number) => string) => (v && v.low !== v.high ? `de ${say(v.low)} a ${say(v.high)}` : undefined);
const table = (title: string, columns: string[], data: string[][]): Card[] => (data.length ? [{ type: 'table', title, columns, rows: data }] : []);
const rows = (title: string, items: ListItem[]): Card[] => (items.length ? [{ type: 'list', title: items.length > 6 ? `${title} (6 de ${items.length})` : title, items: items.slice(0, 6) }] : []);
function videos(title: string, all: Json[], metric: string, usual = false): Card[] {
  const unit = METRIC[metric]?.[1] ?? 'whole';
  const items = all.slice(0, 8).map((v): ListItem => ({
    title: v.title || 'Sem título', detail: [network(v.platform), when(v.published_at).slice(0, 5), isNum(v.against_usual) && !usual ? `${v.against_usual.toLocaleString('pt-BR')}x o normal` : ''].filter(Boolean).join(' · '),
    value: usual && isNum(v.against_usual) ? `${v.against_usual.toLocaleString('pt-BR')}x` : isNum(v.metrics?.[metric]) ? said(v.metrics[metric], unit) : undefined, href: v.url ?? undefined, platform: v.platform, ...(v.clip?.clip_id ?? v.clipId ? { clip: v.clip?.clip_id ?? v.clipId } : {}),
  }));
  // Covers only say something when most videos have one.
  return items.filter((i) => i.clip).length >= Math.max(2, items.length / 2) ? [{ type: 'gallery', title, items }] : rows(title, items);
}

export function cardsFor(tool: string, result: unknown, args: Record<string, unknown>): Card[] {
  if (!result || typeof result !== 'object') return [];
  try {
    return CARDS[tool]?.(result, args) ?? [];
  } catch {
    // A result in a shape this file does not know still reaches the model as text.
    return [];
  }
}

// --- For the model ----------------------------------------------------------

/** Nothing empty, long texts cut, long lists shortened. */
function squeeze(v: Json, most: number, chars: number): Json {
  if (typeof v === 'string') return v.length > chars ? `${v.slice(0, chars)}…` : v;
  if (isNum(v)) return Math.round(v * 100) / 100;
  if (Array.isArray(v)) {
    const kept = v.slice(0, most).map((x) => squeeze(x, most, chars));
    return v.length > most ? [...kept, `(mais ${v.length - most} fora desta lista)`] : kept;
  }
  if (v && typeof v === 'object') {
    const out: Json = {};
    for (const [k, x] of Object.entries(v)) {
      if (x === null || x === undefined || x === '' || (Array.isArray(x) && !x.length) || /avatar|thumbnail|^image$|accountId|createdAt|startedAt|read_at/i.test(k)) continue;
      const y = squeeze(x, most, chars);
      if (y && typeof y === 'object' && !Array.isArray(y) && !Object.keys(y).length) continue;
      out[k] = y;
    }
    return out;
  }
  return v;
}

const SHORTER: Record<string, (r: Json) => Json> = {
  get_metrics: (r) => {
    // The networks report a day or two late: a last day at zero has not been counted yet.
    const all = list(r.daily);
    const late = all.slice(-3).reverse().findIndex((d) => d.views > 0);
    const days = late > 0 ? all.slice(0, -late) : all;
    const [most, ...others] = [...days].sort((a, b) => b.views - a.views);
    const least = others.at(-1);
    const sum = (part: Json[]) => part.reduce((s, d) => s + (d.views ?? 0), 0);
    return { days: r.days, total_views: r.total, per_day: r.perDay, posts: r.posts, views_per_post: r.viewsPerPost, the_period_before: r.previous ?? 'não se sabe', by_network: list(r.byChannel).map((c) => `${network(c.platform)}: ${whole(c.views)} views, ${whole((c.share ?? 0) * 100)}% do total${c.posts ? `, ${c.posts} posts, ${whole(c.views / c.posts)} views por post` : ''}`), last_7_days: sum(days.slice(-7)), the_7_days_before: days.length >= 14 ? sum(days.slice(-14, -7)) : null, day_with_most_views: most && { date: most.date, views: most.views }, day_with_fewest_views: least && { date: least.date, views: least.views } };
  },
  list_video_analytics: (r) => ({
    total: r.total,
    // The same clip on four networks is one idea that worked, not four.
    different_clips: new Set(list(r.videos).map((v) => v.clip?.clip_id ?? v.title)).size,
    videos: list(r.videos).map((v) => ({ post_id: v.post_id, title: v.title, platform: v.platform, posted: when(v.published_at), duration_sec: v.duration_sec, against_usual: v.against_usual, ...(v.stopped_at ? { onde_parou: STOPPED[v.stopped_at as keyof typeof STOPPED] } : {}), ...v.metrics, hook: v.clip?.hook, clip_id: v.clip?.clip_id })),
    missing: r.missing,
  }),
  list_posts: (r) => list(r).map((p) => ({ post_id: p.post_id, clip_id: p.clip_id, title: p.title, platform: p.platform, status: p.status, when: when(p.published_at ?? p.scheduled_at), views: p.views, error: p.error })),
  get_posting_heatmap: (r) => ({ videos: r.videos, days: r.days, best_times: list(r.best).map((b) => ({ dia: bandWord(b.weekday), horario: b.slot, against_usual: b.against_usual, videos: b.videos, weak: b.weak })) }),
  get_posting_mode: (r) => ({ modo: MODE_NAME[r.settings?.mode], times: r.settings?.times, platforms: r.settings?.platforms, waiting: r.waiting, review: r.review, next: list(r.next).slice(0, 10).map((p) => ({ title: p.title, platform: p.platform, when: when(p.at) })), what_each_does: 'Manual: só o usuário posta. Regrado: o que ele aprova na Revisão sai sozinho. Sem leis: todo clipe pronto sai, aprovado ou não.' }),
  viewx_forecast: (r) => ({ ...r, daily_views: undefined, dailyRevenue: undefined, daily_revenue: undefined }),
  get_video_analytics: (r) => ({ ...r, history: list(r.history).slice(-5), retention: r.retention && { ...r.retention, curve: undefined }, platform_numbers: undefined, url: undefined }),
};

const BUDGET = 4500;
export function textFor(tool: string, result: unknown, budget = BUDGET): string {
  if (typeof result === 'string') return result.slice(0, budget);
  const base = result && typeof result === 'object' ? (SHORTER[tool]?.(result) ?? result) : result;
  for (const [most, chars] of [[20, 400], [12, 240], [8, 160], [5, 120], [3, 80]] as const) {
    const out = JSON.stringify(squeeze(base, most, chars)) ?? '';
    if (out.length <= budget) return out;
  }
  return `${JSON.stringify(squeeze(base, 2, 60)).slice(0, budget)}…`;
}

// --- Numbers in an answer ---------------------------------------------------

/** Numbers of 100 and up written in `text`, "101,5 mil" as 101500. Dates, years and links are not amounts. */
export function amounts(text: string): number[] {
  const clean = text.replace(/https?:\S+/g, ' ').replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b|\b\d{4}-\d{2}-\d{2}\S*|\b20[23]\d\b/g, ' ');
  const out: number[] = [];
  for (const m of clean.matchAll(/(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)\s*(mil(?:hões|hão)?|mi|bi|k|m)?(?![\p{L}\d])/giu)) {
    const raw = m[1]!;
    const n = /^\d{1,3}(\.\d{3})+/.test(raw) ? Number(raw.replace(/\./g, '').replace(',', '.')) : Number(raw.replace(',', '.'));
    const unit = m[2]?.toLowerCase();
    const value = n * (unit === 'mil' || unit === 'k' ? 1e3 : unit === 'bi' ? 1e9 : unit ? 1e6 : 1);
    if (value >= 100) out.push(value);
  }
  return out;
}

/** Amounts of the answer that nothing read in this conversation supports, sums and differences of two aside. */
export function unsupported(answer: string, evidence: string): number[] {
  const seen = [...new Set([...(evidence.match(/\d+(?:\.\d+)?/g) ?? []).map(Number), ...amounts(evidence)])].filter((n) => n >= 20);
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.02);
  const big = seen.filter((n) => n >= 50).slice(0, 400);
  return [...new Set(amounts(answer))].filter((n) => !seen.some((s) => near(n, s)) && !big.some((a, i) => big.some((b, j) => j > i && (near(n, a + b) || near(n, Math.abs(a - b))))));
}

/** Percentages of the answer that were neither read nor follow from two amounts the answer itself gives. */
export function unsupportedShares(answer: string, evidence: string): number[] {
  const seen = (evidence.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(',', '.'))).flatMap((n) => (n < 1 ? [n * 100] : [n]));
  const said = amounts(answer);
  const near = (a: number, b: number) => Math.abs(a - b) <= 1;
  const follows = (n: number) => said.some((a) => said.some((b) => b > 0 && a !== b && (near(n, (a / b) * 100) || near(n, Math.abs(a / b - 1) * 100))));
  const shares = [...answer.matchAll(/(\d{1,3}(?:[.,]\d+)?)\s?%/g)].map((m) => Number(m[1]!.replace(',', '.')));
  return [...new Set(shares)].filter((n) => n > 0 && n !== 100 && !seen.some((s) => near(n, s)) && !follows(n));
}

/** An id tells the owner nothing: a line that is only one goes, elsewhere just the id does. */
export const withoutIds = (text: string) => text
  .replace(/^[-*•\s]*[^\n:]{0,40}:?[\s*`]*\bcm[a-z0-9]{20,}\b[`*.\s]*(\n|$)/gm, '')
  .replace(/\s*\(?(?:\b\w+_id\b\s*[:=]?\s*)?`?\bcm[a-z0-9]{20,}\b`?\)?/g, '');
