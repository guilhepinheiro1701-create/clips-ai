'use client';

/**
 * Plano: the championship schedule and the view goals, on one dense screen.
 *
 * Campaign facts and the projection come from plan-data; the posts that went
 * out or are queued come from /api/social/posts, matched to a campaign by
 * their project's name. Today's quota, the month calendar and each campaign's
 * row all count distinct videos, since one clip goes to three networks.
 */
import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { CalendarClock, Check, Copy, Flag, ListOrdered, Radio, Target, Timer, Trophy } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Hint } from '@/components/ui/tooltip';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { AnimatedCircularProgressBar } from '@/components/magicui/animated-circular-progress-bar';
import { BlurFade } from '@/components/magicui/blur-fade';
import { PageHeader } from '@/components/common/page-header';
import { usePageCommands } from '@/components/layout/page-commands';
import { api } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { CAMPAIGNS, DAILY_SLOTS, LESSONS, PLAN_UPDATED, SCENARIOS, daysLeft, projectViews, type PlanCampaign, type Scenario } from './plan-data';
import { PLATFORM_SHORT, TZ, campaignByName, dayKey, postDay, postTime, slotOf, type PlanPost } from './plan-posts';
import { PlanCalendar, quotaOn } from './plan-calendar';

const chartLoading = () => <Skeleton className="h-64 w-full rounded-lg" />;
const GoalChart = dynamic(() => import('./goal-chart').then((m) => m.GoalChart), { ssr: false, loading: chartLoading });
const LeadersChart = dynamic(() => import('./goal-chart').then((m) => m.LeadersChart), { ssr: false, loading: chartLoading });

const fmt = (n: number) => n.toLocaleString('pt-BR');
const short = (key: string) => new Date(`${key}T12:00:00-03:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', timeZone: TZ });

const STATUS_BADGE: Record<PlanCampaign['status'], { label: string; variant: 'success' | 'default' | 'warning' }> = {
  active: { label: 'Ativa', variant: 'success' },
  new: { label: 'Nova', variant: 'default' },
  reduced: { label: 'Reduzida', variant: 'warning' },
};

const tagsOf = (c: PlanCampaign) => [c.hashtag, ...c.mentions].join(' ');

async function copyTags(c: PlanCampaign) {
  try {
    await navigator.clipboard.writeText(tagsOf(c));
    toast.success(`Tags de ${c.name} copiadas`, { description: tagsOf(c) });
  } catch {
    toast.error('Não deu para copiar. Selecione o texto à mão.');
  }
}

export function PlanView() {
  const [posts, setPosts] = useState<PlanPost[] | null>(null);
  const [projects, setProjects] = useState<Map<string, string>>(new Map());
  const [scenario, setScenario] = useState<Scenario>('target');
  const now = useMemo(() => new Date(), []);
  const today = dayKey(now);

  useEffect(() => {
    api
      .get<{ posts: PlanPost[] }>('/api/social/posts?limit=200')
      .then((r) => setPosts(r.posts))
      .catch(() => setPosts([]));
    api
      .get<{ items: Array<{ id: string; name: string }> }>('/api/projects?pageSize=100')
      .then((r) => setProjects(new Map(r.items.map((p) => [p.id, p.name]))))
      .catch(() => {});
  }, []);

  // The window every timeline and the chart share: today to the last deadline.
  const windowStart = useMemo(() => new Date(`${today}T00:00:00-03:00`), [today]);
  const lastEnd = CAMPAIGNS.reduce((m, c) => (c.end > m ? c.end : m), CAMPAIGNS[0]!.end);
  const windowEnd = useMemo(() => new Date(`${lastEnd}T23:59:00-03:00`), [lastEnd]);
  const span = windowEnd.getTime() - windowStart.getTime();
  const projection = useMemo(() => projectViews(windowStart, windowEnd), [windowStart, windowEnd]);
  const final = projection[projection.length - 1]!;

  const live = CAMPAIGNS.filter((c) => daysLeft(c.end, now) > 0);
  const quotaToday = quotaOn(today).reduce((n, c) => n + c.perDay, 0);
  const next = [...live].sort((a, b) => a.end.localeCompare(b.end))[0] ?? null;
  const deadlines = useMemo(() => {
    const byDay = new Map<string, string[]>();
    for (const c of CAMPAIGNS) {
      if (c.end < today) continue;
      const day = new Date(`${c.end}T12:00:00-03:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: TZ });
      byDay.set(day, [...(byDay.get(day) ?? []), c.name.split(' ')[0]!]);
    }
    return [...byDay].map(([day, names]) => ({ day, names }));
  }, [today]);

  // Today's posts, as distinct videos and per campaign.
  const todays = useMemo(() => (posts ?? []).filter((p) => postDay(p) === today), [posts, today]);
  const videosToday = new Set(todays.map((p) => p.clipId ?? p.id)).size;
  const campaignOfPost = (p: PlanPost) => (p.projectId ? campaignByName(projects.get(p.projectId) ?? '') : null);
  const doneToday = (c: PlanCampaign) => new Set(todays.filter((p) => campaignOfPost(p)?.slug === c.slug).map((p) => p.clipId ?? p.id)).size;
  const queued = (posts ?? []).filter((p) => p.status === 'scheduled').length;
  const nowMinutes = Number(postTimeNow(now).slice(0, 2)) * 60 + Number(postTimeNow(now).slice(3));

  const leaders = CAMPAIGNS.flatMap((c) => c.leaders.map((l, i) => ({ label: `${c.name.split(' ')[0]} · ${i + 1}º ${l.handle}`, perPost: Math.round(l.views / l.posts), campaign: c.name })))
    .sort((a, b) => b.perPost - a.perPost)
    .slice(0, 8);

  usePageCommands([
    ...(Object.keys(SCENARIOS) as Scenario[]).map((k) => ({ id: `plan-sc-${k}`, label: `Meta: cenário ${SCENARIOS[k].label}`, icon: Target, onSelect: () => setScenario(k) })),
    ...CAMPAIGNS.map((c) => ({ id: `plan-tags-${c.slug}`, label: `Copiar tags de ${c.name}`, icon: Copy, keywords: [c.hashtag], onSelect: () => void copyTags(c) })),
  ]);

  const s = SCENARIOS[scenario];
  const perDayNeeded = Math.round(final[scenario] / Math.max(1, projection.length - 1));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Plano"
        description={`Campeonatos Viewx: cotas, prazos e metas de views. Campanhas lidas em ${new Date(PLAN_UPDATED).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}.`}
      />

      {/* KPI strip */}
      <BlurFade delay={0.02} className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Kpi icon={Radio} label="Campanhas no ar" value={live.length} hint={`${live.filter((c) => c.status !== 'reduced').length} cheias · ${live.filter((c) => c.status === 'reduced').length} reduzida`} />
        <Kpi icon={CalendarClock} label="Vídeos hoje" value={videosToday} suffix={` / ${quotaToday}`} hint="cada um em TikTok, YT e IG" />
        <Kpi icon={ListOrdered} label="Na fila" value={posts ? queued : 0} hint="posts agendados" loading={posts === null} />
        <Kpi icon={Timer} label="Próximo prazo" value={next ? daysLeft(next.end, now) : 0} suffix=" dias" hint={next ? `${next.name} · ${short(next.end)}` : '—'} />
        <Kpi icon={Target} label={`Projeção · ${s.label}`} value={final[scenario]} compact hint={`até ${final.day} · ~${fmt(perDayNeeded)}/dia`} className="col-span-2 md:col-span-1" />
      </BlurFade>

      <div className="grid gap-4 lg:grid-cols-12 [&>*]:min-w-0">
        {/* Goal chart */}
        <BlurFade delay={0.06} className="lg:col-span-8">
          <Card className="h-full">
            <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 space-y-0 pb-2">
              <div className="space-y-1">
                <CardTitle className="text-base">Views acumuladas</CardTitle>
                <CardDescription className="max-w-[60ch] text-xs">
                  Projeção, não medição: {s.videosPerDay} vídeos/dia, {fmt(s.startViews)} views por vídeo hoje,{' '}
                  {s.weeklyGrowth === 1 ? 'sem crescimento' : `+${Math.round((s.weeklyGrowth - 1) * 100)}% por semana`}.
                </CardDescription>
              </div>
              <Tabs value={scenario} onValueChange={(v) => setScenario(v as Scenario)}>
                <TabsList className="h-8">
                  {(['conservative', 'base', 'target'] as Scenario[]).map((k) => (
                    <TabsTrigger key={k} value={k} className="h-6 px-2.5 text-xs">
                      {SCENARIOS[k].label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
                <span className="text-3xl font-semibold tracking-tight">
                  <AnimatedNumber value={final[scenario]} />
                </span>
                <span className="text-xs text-muted-foreground">views até {final.day}</span>
                <span className="ml-auto flex gap-4 text-xs text-muted-foreground">
                  {(['conservative', 'base', 'target'] as Scenario[])
                    .filter((k) => k !== scenario)
                    .map((k) => (
                      <span key={k}>
                        {SCENARIOS[k].label} <span className="font-medium tabular-nums text-foreground">{fmt(final[k])}</span>
                      </span>
                    ))}
                </span>
              </div>
              <GoalChart data={projection} active={scenario} deadlines={deadlines} />
            </CardContent>
          </Card>
        </BlurFade>

        {/* Today */}
        <BlurFade delay={0.1} className="lg:col-span-4">
          <Card className="h-full">
            <CardHeader className="flex-row items-center gap-4 space-y-0 pb-3">
              <AnimatedCircularProgressBar
                className="size-16 shrink-0 text-sm"
                value={Math.min(videosToday, Math.max(1, quotaToday))}
                max={Math.max(1, quotaToday)}
                gaugePrimaryColor="hsl(var(--foreground))"
                gaugeSecondaryColor="hsl(var(--muted))"
              >
                <span className="text-xs tabular-nums">
                  {videosToday}/{quotaToday}
                </span>
              </AnimatedCircularProgressBar>
              <div className="space-y-1">
                <CardTitle className="text-base">Hoje</CardTitle>
                <CardDescription className="text-xs">
                  {videosToday} de {quotaToday} vídeos da cota. {quotaToday - videosToday > 0 ? `Faltam ${quotaToday - videosToday}.` : 'Cota cheia.'}
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <ol className="relative flex flex-col gap-1.5 border-l border-border pl-4" aria-label="Horários de hoje">
                {DAILY_SLOTS.map((slot) => {
                  const inSlot = todays.filter((p) => slotOf(p) === slot);
                  const [h, m] = slot.split(':').map(Number) as [number, number];
                  const passed = h * 60 + m < nowMinutes;
                  return (
                    <li key={slot} className="relative">
                      <span
                        className={cn(
                          'absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-background',
                          inSlot.length ? 'bg-foreground' : passed ? 'bg-muted-foreground/40' : 'bg-muted',
                        )}
                        aria-hidden
                      />
                      <div className="flex items-baseline gap-2 text-sm">
                        <span className={cn('w-11 shrink-0 tabular-nums', passed && !inSlot.length ? 'text-muted-foreground/60' : 'font-medium')}>{slot}</span>
                        {inSlot.length ? (
                          <span className="min-w-0 flex-1 truncate text-xs">
                            <span className="font-semibold">{[...new Set(inSlot.map((p) => PLATFORM_SHORT[p.platform] ?? p.platform))].join(' ')}</span>{' '}
                            {inSlot[0]!.clipTitle ?? 'Clip'}
                            {new Set(inSlot.map((p) => p.clipId)).size > 1 && ` +${new Set(inSlot.map((p) => p.clipId)).size - 1}`}
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">{posts === null ? '…' : passed ? 'passou vazio' : 'livre'}</span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
              <div className="flex flex-col gap-2">
                <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Cota por campanha</span>
                {quotaOn(today).map((c) => {
                  const done = doneToday(c);
                  return (
                    <div key={c.slug} className="grid grid-cols-[6.5rem_1fr_2.5rem] items-center gap-2 text-xs">
                      <span className="truncate">{c.name}</span>
                      <span className="flex gap-0.5" aria-label={`${done} de ${c.perDay}`}>
                        {Array.from({ length: c.perDay }, (_, i) => (
                          <span key={i} className={cn('h-1.5 flex-1 rounded-full', i < done ? 'bg-foreground' : 'bg-muted')} />
                        ))}
                      </span>
                      <span className="text-right tabular-nums text-muted-foreground">
                        {done}/{c.perDay}
                      </span>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </BlurFade>

        {/* Calendar */}
        <BlurFade delay={0.14} className="lg:col-span-7">
          <Card className="h-full">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Calendário</CardTitle>
              <CardDescription className="text-xs">Vídeos postados ou agendados contra a cota de cada dia. Clique num dia para ver os posts.</CardDescription>
            </CardHeader>
            <CardContent>
              <PlanCalendar posts={posts} today={today} />
            </CardContent>
          </Card>
        </BlurFade>

        {/* Campaigns */}
        <BlurFade delay={0.18} className="lg:col-span-5">
          <Card className="h-full">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Flag className="size-4" /> Campanhas
              </CardTitle>
              <CardDescription className="text-xs">Barra = período até o prazo (linha = hoje). Clique nas tags para copiar.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col divide-y divide-border">
              {CAMPAIGNS.map((c) => {
                const start = Math.max(new Date(`${c.start}T00:00:00-03:00`).getTime(), windowStart.getTime());
                const end = new Date(`${c.end}T23:59:00-03:00`).getTime();
                const left = ((start - windowStart.getTime()) / span) * 100;
                const width = Math.max(1, ((end - start) / span) * 100);
                const remaining = daysLeft(c.end, now);
                const badge = STATUS_BADGE[c.status];
                return (
                  <div key={c.slug} className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center gap-2">
                      <a href={`https://viewx.com.br/c/${c.slug}`} target="_blank" rel="noreferrer" className="truncate text-sm font-medium hover:underline">
                        {c.name}
                      </a>
                      <Badge variant={badge.variant} className="px-1.5 py-0 text-[10px]">
                        {badge.label}
                      </Badge>
                      <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
                        <span className="font-semibold text-foreground">{c.perDay}</span>/dia · {remaining} d
                      </span>
                    </div>
                    <div className="relative h-2 rounded-full bg-muted">
                      <div
                        className={cn('absolute inset-y-0 rounded-full', c.status === 'reduced' ? 'bg-warning/60' : 'bg-foreground/70')}
                        style={{ left: `${left}%`, width: `${Math.min(width, 100 - left)}%` }}
                        title={`${short(c.start)} → ${short(c.end)}`}
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[11px] text-muted-foreground" title={c.note}>
                        {c.prize} · {c.note}
                      </span>
                      <CopyTags campaign={c} />
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </BlurFade>

        {/* Leaders */}
        <BlurFade delay={0.22} className="lg:col-span-7">
          <Card className="h-full">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Trophy className="size-4" /> Views por post dos líderes
              </CardTitle>
              <CardDescription className="text-xs">Top 1 e 2 de cada tabela: quanto vale um post forte em cada campanha.</CardDescription>
            </CardHeader>
            <CardContent>
              <LeadersChart rows={leaders} />
            </CardContent>
          </Card>
        </BlurFade>

        {/* Lessons */}
        <BlurFade delay={0.26} className="lg:col-span-5">
          <Card className="h-full">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">O que os líderes ensinam</CardTitle>
              <CardDescription className="text-xs">Dos rankings e dos cortes que estouraram nas últimas 2 semanas.</CardDescription>
            </CardHeader>
            <CardContent>
              <ol className="flex flex-col gap-2.5">
                {LESSONS.map((l, i) => (
                  <li key={l.title} className="grid grid-cols-[1.25rem_1fr] gap-2">
                    <span className="text-xs font-semibold tabular-nums text-muted-foreground">{i + 1}</span>
                    <span>
                      <span className="block text-sm font-medium leading-snug">{l.title}</span>
                      <span className="block text-xs leading-relaxed text-muted-foreground">{l.body}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </BlurFade>
      </div>
    </div>
  );
}

function postTimeNow(d: Date) {
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
}

function CopyTags({ campaign }: { campaign: PlanCampaign }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <Hint label="Copiar hashtag e @ da campanha">
      <button
        type="button"
        onClick={() => void copyTags(campaign).then(() => setDone(true))}
        className="ml-auto inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-border px-2 font-mono text-[11px] transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]"
      >
        {done ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
        {campaign.hashtag}
        {campaign.mentions.length > 0 && <span className="text-muted-foreground">+{campaign.mentions.length}</span>}
      </button>
    </Hint>
  );
}

function Kpi({
  icon: Icon,
  label,
  value,
  suffix,
  hint,
  compact,
  loading,
  className,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number;
  suffix?: string;
  hint: string;
  compact?: boolean;
  loading?: boolean;
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardContent className="flex flex-col gap-1 p-3.5">
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Icon className="size-3.5" /> {label}
        </span>
        {loading ? (
          <Skeleton className="h-7 w-12" />
        ) : (
          <span className="text-2xl font-semibold leading-tight tracking-tight">
            <AnimatedNumber value={value} countUp format={compact ? { notation: 'compact', maximumFractionDigits: 1 } : undefined} />
            {suffix && <span className="text-sm font-normal text-muted-foreground">{suffix}</span>}
          </span>
        )}
        <span className="truncate text-[11px] text-muted-foreground" title={hint}>
          {hint}
        </span>
      </CardContent>
    </Card>
  );
}
