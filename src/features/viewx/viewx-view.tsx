'use client';

/**
 * Viewx: the championships in seven parts. Resumo has the money, what to do
 * next and where each campaign is heading; Campanhas every one running, with
 * advice; Rankings, Simular and Metas are in tools.tsx; Posts and Ganhos in
 * account.tsx; one clipper, who the owner follows and the best split of their
 * views in people.tsx.
 *
 * Every number comes from the server (src/lib/viewx), so this page, the
 * phone and Claude's tools always agree.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Calculator, CircleCheck, CircleX, Clapperboard, Clock, Coins, Film, LayoutDashboard, LayoutGrid, Medal, RefreshCw, Search, Settings, Star, Target, Trophy, UserCheck, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { SearchField } from '@/components/common/search-field';
import { Chip, Figure, Labelled, Panel, Row, Segments, Status, Tag } from '@/components/glass';
import { Meter, Trend, type TrendPoint } from '@/components/glass/charts';
import { usePageCommands } from '@/components/layout/page-commands';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { dayAndTime } from '@/features/post/post-row';
import { platformHue, platformName } from '@/features/post/posts';
import { api, describeError } from '@/lib/client/api';
import type { ViewxCampaign } from '@/lib/viewx/types';
import { brl, compact } from '@/lib/words';
import type { SyncOutcome, ViewxReport } from '@/viewx/service';
import { AdviceCard, Balance, CampaignDialog, CampaignPicture, GoalCard, OutlookCard, VERDICT, shortName } from './parts';
import { Money, Posts } from './account';
import { ClipperDialog, Following, SplitCard } from './people';
import { ViewxAccount } from './settings';
import { Goals, Rankings, Simulator } from './tools';

type Part = 'overview' | 'campaigns' | 'rankings' | 'posts' | 'money' | 'simulate' | 'goals';
const PARTS: Array<{ value: Part; label: string; icon: typeof Star }> = [
  { value: 'overview', label: 'Resumo', icon: LayoutDashboard }, { value: 'campaigns', label: 'Campanhas', icon: Clapperboard }, { value: 'rankings', label: 'Rankings', icon: Trophy },
  { value: 'posts', label: 'Posts', icon: Film }, { value: 'money', label: 'Ganhos', icon: Wallet }, { value: 'simulate', label: 'Simular', icon: Calculator }, { value: 'goals', label: 'Metas', icon: Target },
];
const WINDOWS = [7, 15, 30, 60, 90];

/** The owner's choices, kept in this browser. */
function useKept(key: string, start: number) {
  const [value, setValue] = useState(start);
  useEffect(() => {
    const kept = Number(localStorage.getItem(`viewx:${key}`));
    if (kept > 0) setValue(kept);
  }, [key]);
  const set = (n: number) => {
    setValue(n);
    localStorage.setItem(`viewx:${key}`, String(n));
  };
  return [value, set] as const;
}

export function ViewxView() {
  const [part, setPart] = useState<Part>('overview');
  const [days, setDays] = useKept('days', 30);
  const [cost, setCost] = useKept('cost', 0);
  const [gain, setGain] = useKept('gain', 7);
  const [report, setReport] = useState<ViewxReport | null>(null);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [settings, setSettings] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [person, setPerson] = useState<string | null>(null);
  /** What a campaign's dialog hands on to the simulator or the goals. */
  const [picked, setPicked] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setReport(await api.get<ViewxReport>(`/api/viewx?days=${days}&cost=${cost}&gain=${gain}`));
      setError(null);
    } catch (err) {
      setError(describeError(err));
    }
  }, [days, cost, gain]);
  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), 60_000);
    return () => clearInterval(t);
  }, [load]);

  const sync = async () => {
    setSyncing(true);
    try {
      const { sync: r } = await api.post<{ sync: SyncOutcome }>('/api/viewx/sync', {}, { timeoutMs: 180_000 });
      if (r.authExpired) toast.error('A Viewx pede para você entrar de novo.');
      else toast.success('Viewx lida agora');
      await load();
    } catch (err) {
      toast.error(describeError(err).message);
    } finally {
      setSyncing(false);
    }
  };
  const go = (to: Part, campaign: string | null = null) => {
    setPicked(campaign);
    setOpen(null);
    setPart(to);
  };
  usePageCommands([
    { id: 'vx-sync', label: 'Ler a Viewx agora', icon: RefreshCw, disabled: syncing, onSelect: () => void sync() },
    { id: 'vx-account', label: 'Conta da Viewx', icon: Settings, onSelect: () => setSettings(true) },
  ]);

  const data = report?.data;
  const f = report?.forecast ?? null;
  const i = report?.insights ?? null;
  const campaign = data?.campaigns.find((c) => c.id === open);
  const busy = syncing || report?.status.syncing;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Viewx"
        description={report?.takenAt ? `Lida ${dayAndTime(new Date(report.takenAt))}` : undefined}
        actions={
          <>
            {report?.status.connected && <Button variant="outline" loading={busy} onClick={() => void sync()}>{!busy && <RefreshCw />} Ler agora</Button>}
            <Button variant="outline" size="icon" aria-label="Conta e custos" onClick={() => setSettings(true)}><Settings /></Button>
          </>
        }
      />
      {!report && (error ? <ErrorState title={error.title} message={error.message} onRetry={() => void load()} /> : <Loading />)}
      {report && error && <Status tone="warn">Mostrando o que havia antes. {error.message}</Status>}
      {report?.status.authExpired ? <Tag tone="bad" onClick={() => setSettings(true)}>A Viewx pede para você entrar de novo</Tag> : report?.status.lastError && <Status tone="bad">{report.status.lastError}</Status>}
      {report && !data && (
        <EmptyState
          icon={Trophy} title={report.status.connected ? 'Lendo a Viewx' : 'Conectar a Viewx'}
          description={report.status.connected ? 'A primeira leitura da sua conta leva alguns segundos.' : 'Entre com sua conta para acompanhar rankings, ganhos e previsões. O login fica no seu servidor.'}
          action={report.status.connected ? <Button loading={busy} onClick={() => void sync()}>Ler agora</Button> : <Button size="lg" onClick={() => setSettings(true)}><Trophy /> Conectar</Button>}
        />
      )}
      {report && data && (
        <>
          <Segments
            label="Parte da Viewx" value={part} onChange={(p) => go(p)}
            options={PARTS}
          />
          {part === 'overview' && <Overview report={report} days={days} onDays={setDays} gain={gain} onOpen={setOpen} onClipper={setPerson} onPart={go} onConnect={() => setSettings(true)} />}
          {part === 'campaigns' && <Campaigns report={report} onOpen={setOpen} />}
          {part === 'rankings' && <Rankings data={data} insights={i} days={gain} onDays={setGain} onClipper={setPerson} />}
          {part === 'posts' && <Posts data={data} />}
          {part === 'money' && i && <Money data={data} money={i.money} />}
          {part === 'simulate' && <Simulator data={data} insights={i} start={picked ? [picked] : null} />}
          {part === 'goals' && <Goals data={data} insights={i} start={picked} onSaved={load} />}
        </>
      )}
      {campaign && data && (
        <CampaignDialog
          campaign={campaign} advice={i?.advice.find((a) => a.campaignId === campaign.id)} outlook={f?.campaigns.find((c) => c.campaignId === campaign.id)} board={data.boards[campaign.id]}
          onClose={() => setOpen(null)} onSimulate={() => go('simulate', campaign.id)} onGoal={() => go('goals', campaign.id)} onClipper={(name) => { setOpen(null); setPerson(name); }}
        />
      )}
      {person && data && <ClipperDialog key={person} username={person} days={gain} data={data} onClose={() => setPerson(null)} onCampaign={(id) => { setPerson(null); setOpen(id); }} onChanged={load} />}
      {report && (
        <Dialog open={settings} onOpenChange={setSettings}>
          <DialogContent className="max-w-md">
            <DialogHeader><DialogTitle>Conta da Viewx</DialogTitle></DialogHeader>
            <ViewxAccount status={report.status} onStatus={(status) => { if (status) setReport({ ...report, status }); void load(); }} />
            <Costs value={cost} onChange={setCost} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function Costs({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(value ? String(value) : '');
  return (
    <Labelled label="Custos por mês, em reais" htmlFor="vx-cost" hint="Luz, IA, ferramentas. Sai do lucro previsto.">
      <Input id="vx-cost" inputMode="numeric" value={text} placeholder="0" onChange={(e) => setText(e.target.value.replace(/\D/g, '').slice(0, 7))} onBlur={() => onChange(Number(text) || 0)} />
    </Labelled>
  );
}

function Overview({ report, days, onDays, gain, onOpen, onClipper, onPart, onConnect }: { report: ViewxReport; days: number; onDays: (d: number) => void; gain: number; onOpen: (id: string) => void; onClipper: (username: string) => void; onPart: (p: Part) => void; onConnect: () => void }) {
  const { data, forecast: f, insights: i } = report;
  if (!data) return null;
  const moves = i?.advice.filter((a) => a.verdict === 'join' || a.verdict === 'leave').slice(0, 4) ?? [];
  const find = (id: string) => data.campaigns.find((c) => c.id === id);
  const points = (list: Array<{ date: string; low: number | null; base: number | null; high: number | null }>, seen: (n: number) => number | null): TrendPoint[] => list.map((p, n) => ({ date: p.date, seen: seen(n), base: p.base, low: p.low, high: p.high }));
  const channels = Object.entries(i?.stats.byPlatform30 ?? {}).sort((a, b) => b[1] - a[1]);
  const most = channels.reduce((n, [, v]) => n + v, 0) || 1;
  return (
    <div className="space-y-7">
      {data.account ? <Balance available={data.account.balance.available} incoming={data.account.balance.incoming} paid={data.account.balance.paid} minimum={data.account.balance.minimumWithdrawal} /> : <Tag tone="warn" onClick={onConnect}>Só dados públicos. Conecte sua conta para ver posições e ganhos</Tag>}
      {f && (
        <>
          <Segments label="Prever até" value={String(days)} onChange={(v) => onDays(Number(v))} options={WINDOWS.map((d) => ({ value: String(d), label: `${d} dias` }))} />
          <div className="grid gap-6 lg:grid-cols-[minmax(300px,5fr)_minmax(0,8fr)]">
            <Panel title={`Lucro em ${f.horizonDays} dias`} className="flex min-h-[312px] flex-col justify-between gap-6 p-6">
              <div>
                <p className={`text-[44px] font-semibold leading-[52px] tracking-[-0.035em] tabular-nums ${f.profit.base >= 0 ? 'text-tint' : 'text-destructive'}`}>{brl(f.profit.base)}</p>
                <p className="mt-1 text-[15px] text-muted-foreground">Entre {brl(f.profit.low)} e {brl(f.profit.high)}</p>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <Figure value={brl(f.revenue.base)} label="Prêmios" />
                <Figure value={brl(f.cost)} label="Custos" />
                <Figure value={brl(f.recentPerDay)} label="Por dia, 30 dias" />
              </div>
            </Panel>
            <Panel title="Ganhos somados"><Trend points={points(f.earnings, (n) => f.earnings[n]!.earned)} format={(n) => brl(n)} label="Ganhos somados" height={272} /></Panel>
          </div>
        </>
      )}
      {(moves.length > 0 || Boolean(i?.progress.length)) && (
        <div className="grid items-start gap-6 lg:grid-cols-2">
          {moves.length > 0 && (
            <Panel title="O que fazer agora" className="p-2.5" trailing={<Button size="sm" variant="ghost" onClick={() => onPart('campaigns')}>Todas <ArrowRight /></Button>}>
              {moves.map((a) => (
                <Row
                  key={a.campaignId} onClick={() => onOpen(a.campaignId)} lead={<CampaignPicture url={find(a.campaignId)?.image} name={shortName(a.name)} />} title={shortName(a.name)}
                  detail={a.reasons[0]} trail={<span className="shrink-0 text-right"><Status tone={VERDICT[a.verdict][1]}>{VERDICT[a.verdict][0]}</Status>{a.expected > 0 && <span className="block text-[15px] tabular-nums text-success">{brl(a.expected)}</span>}</span>}
                />
              ))}
            </Panel>
          )}
          {Boolean(i?.progress.length) && <Panel title="Metas" bare className="space-y-4">{i!.progress.slice(0, 3).map((g) => <GoalCard key={`${g.kind}-${g.campaignId ?? ''}`} goal={g} />)}</Panel>}
        </div>
      )}
      {i && <div className="grid items-start gap-6 lg:grid-cols-2"><SplitCard split={i.split} data={data} onOpen={onOpen} /><Following clippers={i.clippers} days={gain} onOpen={onClipper} onFind={() => onPart('rankings')} /></div>}
      {f && f.campaigns.length > 0 && (
        <Panel title="Suas campanhas" bare className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {f.campaigns.map((o) => <OutlookCard key={o.campaignId} outlook={o} campaign={find(o.campaignId)} onOpen={() => onOpen(o.campaignId)} />)}
        </Panel>
      )}
      {f && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,8fr)_minmax(300px,5fr)]">
          <Panel title="Views por dia"><Trend points={points(f.views, (n) => f.views[n]!.views)} format={compact} label="Views por dia" height={272} /></Panel>
          <Panel title="Seu ritmo" className="space-y-5 p-6">
            <div className="grid grid-cols-2 gap-4">
              <Figure value={compact(i?.stats.viewsPerDay7 ?? 0)} label="Views por dia, 7 dias" />
              <Figure value={compact(i?.stats.viewsPerPost30 ?? 0)} label="Views por post" />
              <Figure value={(i?.stats.postsPerDay30 ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} label="Posts por dia" />
              <Figure value={compact(f.viewsTotal.base)} label={`Views em ${f.horizonDays} dias`} />
            </div>
            {channels.map(([p, v]) => (
              <div key={p} className="flex items-center gap-3 text-[13px]"><span className="w-[74px] shrink-0 text-muted-foreground">{platformName(p)}</span><Meter value={v / most} hue={platformHue(p)} className="flex-1" /><span className="w-14 text-right tabular-nums">{compact(v)}</span></div>
            ))}
          </Panel>
        </div>
      )}
      {f?.notes.map((n) => <p key={n} className="px-1.5 text-[13px] leading-[18px] text-foreground/50">{n}</p>)}
    </div>
  );
}

const CATEGORIES = [['all', 'Todas', LayoutGrid], ['mine', 'Minhas', UserCheck], ['join', 'Vale entrar', CircleCheck], ['leave', 'Vale sair', CircleX], ['ending', 'Terminando', Clock], ['leaderboard', 'Ranking', Medal], ['cpm', 'Por view', Coins]] as const;
const SORTS = [['advice', 'Recomendadas'], ['prize', 'Maior prêmio'], ['ending', 'Acaba antes'], ['people', 'Menos gente']] as const;
type Sort = (typeof SORTS)[number][0];
type Category = (typeof CATEGORIES)[number][0];
const ORDER = ['join', 'leave', 'stay', 'skip'];

function Campaigns({ report, onOpen }: { report: ViewxReport; onOpen: (id: string) => void }) {
  const [category, setCategory] = useState<Category>('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('advice');
  const advice = useMemo(() => new Map(report.insights?.advice.map((a) => [a.campaignId, a])), [report.insights]);
  const word = q.trim().replace(/^#/, '').toLowerCase();
  const live = (report.data?.campaigns ?? []).filter((c) => (advice.has(c.id) || c.status === 'active') && `${c.name} ${c.slug} ${c.hashtags.join(' ')}`.toLowerCase().includes(word));
  const isIn = (c: ViewxCampaign, k: Category) => {
    const a = advice.get(c.id);
    if (k === 'mine') return c.joined;
    if (k === 'join' || k === 'leave') return a?.verdict === k;
    if (k === 'ending') return (a?.daysLeft ?? 99) <= 3;
    if (k === 'leaderboard' || k === 'cpm') return c.model === k.toUpperCase();
    return true;
  };
  const place = (c: ViewxCampaign) => ORDER.indexOf(advice.get(c.id)?.verdict ?? 'skip');
  const recommended = (a: ViewxCampaign, b: ViewxCampaign) => place(a) - place(b) || (advice.get(b.id)?.score ?? 0) - (advice.get(a.id)?.score ?? 0);
  const order: Record<Sort, (a: ViewxCampaign, b: ViewxCampaign) => number> = {
    advice: recommended,
    prize: (a, b) => (b.prizes[0]?.amount ?? 0) - (a.prizes[0]?.amount ?? 0) || recommended(a, b),
    ending: (a, b) => (advice.get(a.id)?.daysLeft ?? 999) - (advice.get(b.id)?.daysLeft ?? 999) || recommended(a, b),
    people: (a, b) => (a.participantCount ?? Infinity) - (b.participantCount ?? Infinity) || recommended(a, b),
  };
  const shown = live.filter((c) => isIn(c, category)).sort(order[sort]);
  return (
    <div className="space-y-5">
      <SearchField value={q} onChange={setQ} placeholder="Nome ou #hashtag" className="max-w-xl" />
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
        {CATEGORIES.map(([k, label, Icon]) => {
          const n = live.filter((c) => isIn(c, k)).length;
          return <Chip key={k} on={k === category} onClick={() => setCategory(k)}><Icon /> {label}{n > 0 && <span className="text-[13px] tabular-nums opacity-60">{n}</span>}</Chip>;
        })}
      </div>
      <Segments small label="Ordem das campanhas" value={sort} onChange={setSort} options={SORTS.map(([value, label]) => ({ value, label }))} />
      {shown.length ? <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">{shown.map((c) => <AdviceCard key={c.id} campaign={c} advice={advice.get(c.id)} onOpen={() => onOpen(c.id)} />)}</div>
        : <EmptyState icon={Search} title="Nenhuma campanha aqui" description={q ? 'Nada combina com a busca.' : 'Tente outra categoria.'} />}
    </div>
  );
}

const Loading = () => (
  <div className="space-y-6"><Skeleton className="h-[52px] w-96 max-w-full rounded-full" /><Skeleton className="h-28 rounded-2xl" /><div className="grid gap-6 lg:grid-cols-[5fr_8fr]"><Skeleton className="h-80 rounded-2xl" /><Skeleton className="h-80 rounded-2xl" /></div></div>
);
