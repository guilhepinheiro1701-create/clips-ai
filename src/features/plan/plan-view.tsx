'use client';

/**
 * Agenda: what goes out and when, against the championship plan.
 *
 * Calendário has the month, with a dot per post, and the day chosen beside
 * it; Campanhas the quotas, deadlines and tags; Projeção the view goals.
 * Campaign facts and the projection come from plan-data; posts are matched
 * to a campaign by their project's name.
 */
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, Check, ChevronLeft, ChevronRight, Copy, Flag, Plus, Send, Target, TrendingUp } from 'lucide-react';
import { toast } from 'sonner';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Figure, Panel, Ring, Segments, Status, type Tone } from '@/components/glass';
import { Meter, Trend } from '@/components/glass/charts';
import { lit, projectHue } from '@/components/glass/light';
import { usePageCommands } from '@/components/layout/page-commands';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ModeChip } from '@/features/post/modes';
import { PostRow } from '@/features/post/post-row';
import { platformHue, usePosts } from '@/features/post/posts';
import { api } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { compact, count, whole } from '@/lib/words';
import { CAMPAIGNS, DAILY_SLOTS, LESSONS, PLAN_UPDATED, SCENARIOS, daysLeft, projectViews, type PlanCampaign, type Scenario } from './plan-data';
import { TZ, campaignByName, dayKey, postDay, postTime, quotaOn, running, slotOf, videosIn, type PlanPost } from './plan-posts';

type Part = 'calendar' | 'campaigns' | 'goals';
const noon = (key: string) => new Date(`${key}T12:00:00-03:00`);
const short = (key: string) => noon(key).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', timeZone: TZ });

async function copyTags(c: PlanCampaign) {
  const tags = [c.hashtag, ...c.mentions].join(' ');
  try {
    await navigator.clipboard.writeText(tags);
    toast.success(`Tags de ${c.name} copiadas`, { description: tags });
  } catch {
    toast.error('Não deu para copiar. Selecione o texto à mão.');
  }
}

export function PlanView() {
  const { posts, problem, load } = usePosts(200);
  const [projects, setProjects] = useState<Map<string, string>>(new Map());
  const [part, setPart] = useState<Part>('calendar');
  const today = dayKey(new Date());
  const [day, setDay] = useState(today);

  useEffect(() => {
    void api
      .get<{ items: Array<{ id: string; name: string }> }>('/api/projects?pageSize=100')
      .then((r) => setProjects(new Map(r.items.map((p) => [p.id, p.name]))))
      .catch(() => {});
  }, []);

  const byDay = useMemo(() => {
    const map = new Map<string, PlanPost[]>();
    for (const p of posts ?? []) {
      const k = postDay(p);
      if (k) map.set(k, [...(map.get(k) ?? []), p]);
    }
    for (const list of map.values()) list.sort((a, b) => (postTime(a) ?? '').localeCompare(postTime(b) ?? ''));
    return map;
  }, [posts]);

  usePageCommands([
    { id: 'plan-calendar', label: 'Agenda: calendário', icon: CalendarDays, onSelect: () => setPart('calendar') },
    { id: 'plan-goals', label: 'Agenda: projeção de views', icon: Target, onSelect: () => setPart('goals') },
    ...CAMPAIGNS.map((c) => ({ id: `plan-tags-${c.slug}`, label: `Copiar tags de ${c.name}`, icon: Copy, keywords: [c.hashtag], onSelect: () => void copyTags(c) })),
  ]);

  const queued = (posts ?? []).filter((p) => p.status === 'scheduled').length;
  const todays = videosIn(byDay.get(today) ?? []);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Agenda"
        description={posts ? `${todays} de ${count(quotaOn(today), 'vídeo')} hoje · ${count(queued, 'post')} na fila` : undefined}
        actions={<><ModeChip /><Button asChild variant="outline"><Link href="/post"><Plus /> Agendar post</Link></Button></>}
      />
      <Segments label="Parte da agenda" value={part} onChange={setPart} options={[{ value: 'calendar', label: 'Calendário', icon: CalendarDays }, { value: 'campaigns', label: 'Campanhas', icon: Flag }, { value: 'goals', label: 'Projeção', icon: TrendingUp }]} />
      {part === 'calendar' && (
        problem && !posts ? <ErrorState title="A agenda não abriu" message="Não deu para ler os posts agora." onRetry={() => void load()} />
        : !posts ? <div className="grid gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(320px,5fr)]"><Skeleton className="h-[560px] rounded-2xl" /><Skeleton className="h-[420px] rounded-2xl" /></div>
        : (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(320px,5fr)]">
            <Month byDay={byDay} today={today} day={day} onDay={setDay} />
            <Day key={day} day={day} today={today} posts={byDay.get(day) ?? []} projects={projects} onChanged={() => void load()} />
          </div>
        )
      )}
      {part === 'campaigns' && <Campaigns today={today} posts={byDay.get(today) ?? []} projects={projects} />}
      {part === 'goals' && <Goals today={today} />}
    </div>
  );
}

const WEEKDAYS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];

/** Monday-first cells of a month; null outside it. */
function monthCells(year: number, month: number) {
  const first = new Date(Date.UTC(year, month, 1, 12));
  const cells: Array<string | null> = Array.from({ length: (first.getUTCDay() + 6) % 7 }, () => null);
  const days = new Date(Date.UTC(year, month + 1, 0, 12)).getUTCDate();
  for (let d = 1; d <= days; d++) cells.push(`${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  return cells;
}

function Month({ byDay, today, day, onDay }: { byDay: Map<string, PlanPost[]>; today: string; day: string; onDay: (d: string) => void }) {
  const [offset, setOffset] = useState(0);
  const [y, m] = today.split('-').map(Number) as [number, number];
  const at = new Date(Date.UTC(y, m - 1 + offset, 15));
  const title = at.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return (
    <section className="glass p-3 sm:p-5">
      <div className="mb-3 flex items-center gap-1 pl-2">
        <h2 className="flex-1 text-[22px] font-semibold leading-7 tracking-[-0.02em] first-letter:uppercase">{title}</h2>
        {offset !== 0 && <Button size="sm" variant="ghost" onClick={() => { setOffset(0); onDay(today); }}>Hoje</Button>}
        <Button size="icon" variant="ghost" onClick={() => setOffset((o) => o - 1)} aria-label="Mês anterior"><ChevronLeft /></Button>
        <Button size="icon" variant="ghost" onClick={() => setOffset((o) => o + 1)} aria-label="Próximo mês"><ChevronRight /></Button>
      </div>
      <div className="grid grid-cols-7 text-center text-[13px] text-foreground/50">{WEEKDAYS.map((d) => <span key={d} className="py-1.5">{d}</span>)}</div>
      <div className="grid grid-cols-7 gap-1" aria-label={`Calendário de ${title}`}>
        {monthCells(at.getUTCFullYear(), at.getUTCMonth()).map((k, i) => {
          if (!k) return <span key={i} aria-hidden />;
          const posts = byDay.get(k) ?? [];
          const quota = quotaOn(k);
          const videos = videosIn(posts);
          const ends = CAMPAIGNS.filter((c) => c.end === k);
          const on = k === day;
          return (
            <button
              key={k} type="button" onClick={() => onDay(k)} aria-pressed={on}
              aria-label={`${short(k)}: ${count(posts.length, 'post')}, ${videos} de ${count(quota, 'vídeo')}${ends.length ? `, fim de ${ends.map((c) => c.name).join(' e ')}` : ''}`}
              className={cn(
                'press relative flex min-h-[60px] flex-col items-center gap-1 rounded-xl px-1 pt-2 sm:min-h-[78px]',
                on ? 'bg-primary/15 shadow-[inset_0_0_0_1.5px_oklch(0.74_0.15_var(--hue))]' : 'hover:bg-foreground/[0.06]',
              )}
            >
              <span className={cn('grid size-7 place-items-center rounded-full text-[15px] font-medium tabular-nums', k === today ? 'bg-primary text-primary-foreground' : k < today && !on && 'text-foreground/55')}>{Number(k.slice(8))}</span>
              <span className="flex h-2 max-w-full flex-wrap justify-center gap-[3px] overflow-hidden" aria-hidden>
                {posts.slice(0, 5).map((p) => <span key={p.id} style={lit(platformHue(p.platform))} className="size-[6px] rounded-full bg-primary" />)}
              </span>
              {posts.length > 0 && <span className="hidden text-[12px] leading-4 tabular-nums text-foreground/50 sm:block">{quota ? `${videos}/${quota}` : videos}</span>}
              {ends.length > 0 && <Flag className="absolute right-1.5 top-1.5 size-3 text-warning" aria-hidden />}
            </button>
          );
        })}
      </div>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 px-2 text-[13px] text-foreground/50">
        {(['tiktok', 'youtube', 'instagram', 'facebook'] as const).map((p) => <span key={p} style={lit(platformHue(p))} className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-primary" />{{ tiktok: 'TikTok', youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' }[p]}</span>)}
        <span className="inline-flex items-center gap-1.5"><Flag className="size-3 text-warning" /> fim de campanha</span>
      </p>
    </section>
  );
}

const doneFor = (c: PlanCampaign, posts: PlanPost[], projects: Map<string, string>) =>
  videosIn(posts.filter((p) => p.projectId && campaignByName(projects.get(p.projectId) ?? '')?.slug === c.slug));

function Day({ day, today, posts, projects, onChanged }: { day: string; today: string; posts: PlanPost[]; projects: Map<string, string>; onChanged: () => void }) {
  const gap = Math.round((noon(day).getTime() - noon(today).getTime()) / 86_400_000);
  const date = noon(day).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ });
  const title = gap === 0 ? 'Hoje' : gap === 1 ? 'Amanhã' : gap === -1 ? 'Ontem' : null;
  const quota = quotaOn(day);
  const videos = videosIn(posts);
  const ends = CAMPAIGNS.filter((c) => c.end === day);
  const clock = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
  const free = day < today ? [] : DAILY_SLOTS.filter((s) => (day > today || s > clock) && !posts.some((p) => slotOf(p) === s));
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4 pl-1.5">
        <div className="min-w-0 flex-1">
          <h2 className="text-[22px] font-semibold leading-7 tracking-[-0.02em] first-letter:uppercase">{title ?? date}</h2>
          <p className="text-[15px] leading-[21px] text-muted-foreground first-letter:uppercase">{title ? date : count(posts.length, 'post')}</p>
        </div>
        {quota > 0 && <Ring value={videos / quota} size={60} width={6}>{videos}/{quota}</Ring>}
      </div>
      {ends.length > 0 && <Status tone="warn" className="px-1.5">Último dia de {ends.map((c) => c.name).join(' e ')}</Status>}
      <div className="glass p-2.5">
        {posts.length === 0 && <p className="px-3 py-8 text-center text-[15px] text-muted-foreground">Nenhum post neste dia.</p>}
        {posts.map((p) => <PostRow key={p.id} post={p} when="time" onChanged={onChanged} />)}
      </div>
      {free.length > 0 && (
        <Panel title="Horários livres" bare className="flex flex-wrap gap-2">
          {free.map((s) => <Button key={s} asChild size="sm" variant="secondary" className="tabular-nums"><Link href={`/post?when=${day}T${s}`}><Send /> {s}</Link></Button>)}
        </Panel>
      )}
      {quota > 0 && (
        <Panel title="Cota por campanha" className="space-y-4">
          {running(day).map((c) => {
            const done = doneFor(c, posts, projects);
            return (
              <div key={c.slug} className="space-y-1.5">
                <p className="flex justify-between gap-3 text-[15px] leading-[21px]"><span className="truncate">{c.name}</span><span className="tabular-nums text-muted-foreground">{done} de {c.perDay}</span></p>
                <Meter value={done / c.perDay} tone={done >= c.perDay ? 'good' : undefined} />
              </div>
            );
          })}
        </Panel>
      )}
    </div>
  );
}

const STATE: Record<PlanCampaign['status'], [string, Tone]> = { active: ['Ativa', 'good'], new: ['Nova', 'accent'], reduced: ['Reduzida', 'warn'] };

function Campaigns({ today, posts, projects }: { today: string; posts: PlanPost[]; projects: Map<string, string> }) {
  const leaders = CAMPAIGNS.flatMap((c) => c.leaders.map((l) => ({ who: l.handle, where: c.name, each: Math.round(l.views / l.posts) }))).sort((a, b) => b.each - a.each).slice(0, 8);
  const top = leaders[0]?.each ?? 1;
  return (
    <div className="space-y-7">
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {CAMPAIGNS.map((c) => {
          const left = daysLeft(c.end);
          const over = c.end < today;
          const whole = noon(c.end).getTime() - noon(c.start).getTime();
          const passed = Math.max(0, Math.min(1, (noon(today).getTime() - noon(c.start).getTime()) / whole));
          const [label, tone] = over ? (['Encerrada', 'quiet'] as const) : STATE[c.status];
          return (
            <article key={c.slug} style={lit(projectHue(c.slug))} className={cn('glass flex flex-col gap-4 p-[18px]', over && 'opacity-55')}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <a href={`https://viewx.com.br/c/${c.slug}`} target="_blank" rel="noreferrer" className="text-[17px] font-medium leading-[23px] hover:text-tint">{c.name}</a>
                  <p className="text-[13px] leading-[18px] text-muted-foreground">{c.prize}</p>
                </div>
                <Status tone={tone}>{label}</Status>
              </div>
              <div className="space-y-1.5">
                <Meter value={passed} />
                <p className="flex justify-between text-[13px] text-foreground/55"><span>{short(c.start)}</span><span>{over ? 'Acabou' : left <= 1 ? 'Último dia' : `Faltam ${left} dias`}</span><span>{short(c.end)}</span></p>
              </div>
              <p className="flex-1 text-[15px] leading-[21px] text-muted-foreground">{c.note}</p>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[13px] text-muted-foreground">Hoje {doneFor(c, posts, projects)} de {c.perDay}</span>
                <CopyTags campaign={c} />
              </div>
            </article>
          );
        })}
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Panel title="Views por post dos líderes" className="space-y-4">
          {leaders.map((l) => (
            <div key={`${l.where}-${l.who}`} className="space-y-1.5">
              <p className="flex justify-between gap-3 text-[15px] leading-[21px]"><span className="truncate">{l.who} <span className="text-foreground/50">{l.where}</span></span><span className="font-medium tabular-nums">{compact(l.each)}</span></p>
              <Meter value={l.each / top} />
            </div>
          ))}
        </Panel>
        <Panel title="O que os líderes ensinam" className="space-y-5">
          {LESSONS.map((l) => (
            <div key={l.title}>
              <p className="text-[15px] font-medium leading-[21px]">{l.title}</p>
              <p className="mt-0.5 text-[15px] leading-[21px] text-muted-foreground">{l.body}</p>
            </div>
          ))}
        </Panel>
      </div>
      <p className="px-1.5 text-[13px] text-foreground/50">Campanhas lidas em {new Date(PLAN_UPDATED).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}. <Link href="/viewx" className="text-tint hover:underline">Rankings de agora na Viewx</Link></p>
    </div>
  );
}

function CopyTags({ campaign }: { campaign: PlanCampaign }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <Button size="sm" variant="secondary" aria-label={`Copiar tags de ${campaign.name}`} onClick={() => void copyTags(campaign).then(() => setDone(true))}>
      {done ? <Check className="text-success" /> : <Copy />} {campaign.hashtag}{campaign.mentions.length > 0 && ` +${campaign.mentions.length}`}
    </Button>
  );
}

function Goals({ today }: { today: string }) {
  const [scenario, setScenario] = useState<Scenario>('target');
  const last = CAMPAIGNS.reduce((m, c) => (c.end > m ? c.end : m), CAMPAIGNS[0]!.end);
  const data = useMemo(() => projectViews(new Date(`${today}T00:00:00-03:00`), new Date(`${last}T23:59:00-03:00`)), [today, last]);
  const dated = data.map((d, i) => ({ ...d, date: dayKey(new Date(noon(today).getTime() + i * 86_400_000)) }));
  const final = data[data.length - 1]!;
  const s = SCENARIOS[scenario];
  const marks = [...new Set(CAMPAIGNS.filter((c) => c.end >= today).map((c) => c.end))].map((date) => ({ date, label: CAMPAIGNS.filter((c) => c.end === date).map((c) => c.name.split(' ')[0]).join(', ') }));
  return (
    <div className="space-y-6">
      <Segments label="Cenário" value={scenario} onChange={setScenario} options={(['conservative', 'base', 'target'] as Scenario[]).map((k) => ({ value: k, label: SCENARIOS[k].label }))} />
      <div className="grid gap-6 lg:grid-cols-[minmax(280px,4fr)_minmax(0,9fr)]">
        <Panel title={`Até ${short(last)}`} className="flex flex-col gap-6 p-6">
          <div>
            <p className="text-[40px] font-semibold leading-[48px] tracking-[-0.035em] text-tint"><AnimatedNumber value={final[scenario]} format={{ notation: 'compact', maximumFractionDigits: 1 }} /></p>
            <p className="text-[15px] text-muted-foreground">views somadas</p>
          </div>
          <Figure value={whole(final[scenario] / Math.max(1, data.length - 1))} label="Views por dia" />
          <Figure value={s.videosPerDay} label="Vídeos por dia" />
          <Figure value={whole(s.startViews)} label="Views por vídeo hoje" hint={s.weeklyGrowth === 1 ? 'Sem crescer' : `Crescendo ${Math.round((s.weeklyGrowth - 1) * 100)}% por semana`} />
        </Panel>
        <Panel title="Views acumuladas">
          <Trend points={dated.map((d) => ({ date: d.date, base: d[scenario], low: d.conservative, high: d.target }))} format={compact} label="Views acumuladas" height={340} marks={marks} range={['Conservador', 'Meta']} />
          <p className="mt-4 text-[13px] text-foreground/50">Projeção, não medição. A faixa vai do cenário conservador à meta.</p>
        </Panel>
      </div>
    </div>
  );
}
