'use client';

/** The three working parts of the Viewx page: rankings by gain, the simulator, and the goals. */
import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, Minus, Plus, Star, Trophy, Users } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/empty-state';
import { SearchField } from '@/components/common/search-field';
import { Chip, Figure, Labelled, Panel, Segments, Status } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { api, describeError } from '@/lib/client/api';
import type { CampaignRun, GainRow, Simulation, ViewxGoals } from '@/lib/viewx/insights';
import type { Split } from '@/lib/viewx/clippers';
import type { ViewxData } from '@/lib/viewx/types';
import { cn } from '@/lib/utils';
import { brl, compact, count } from '@/lib/words';
import type { ViewxReport } from '@/viewx/service';
import { CampaignHead, CampaignPicture, GoalCard, RankRow, shortName } from './parts';
import { SplitCard } from './people';

type Insights = NonNullable<ViewxReport['insights']>;
const decimal = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const digits = (s: string, max = 10) => s.replace(/\D/g, '').slice(0, max);

const GAINS = [['1', '24 h'], ['3', '3 dias'], ['7', '7 dias'], ['15', '15 dias'], ['30', '30 dias']] as const;

/** Every campaign's board, or everyone added up over all of them. */
export function Rankings({ data, insights, days, onDays, onClipper }: { data: ViewxData; insights: Insights | null; days: number; onDays: (d: number) => void; onClipper: (username: string) => void }) {
  const boards = useMemo(() => data.campaigns.filter((c) => data.boards[c.id]?.rows.length).sort((a, b) => Number(b.joined) - Number(a.joined)), [data]);
  const [picked, setPicked] = useState<string | null>(null);
  const [by, setBy] = useState<'gain' | 'total'>('gain');
  const [only, setOnly] = useState(false);
  const [q, setQ] = useState('');
  const everyone = picked === null;
  const c = boards.find((b) => b.id === picked) ?? boards[0];
  if (!c) return <EmptyState icon={Trophy} title="Nenhum ranking ainda" description="Eles aparecem depois da próxima leitura da Viewx." />;
  const people = insights?.clippers ?? [];
  const followed = new Set(people.filter((p) => p.followed).map((p) => p.username.toLowerCase()));
  const board = data.boards[c.id]!;
  const g = insights?.gains.campaigns.find((x) => x.campaignId === c.id);
  const rows: GainRow[] = (everyone ? people.slice().sort((a, b) => b.totalViews - a.totalViews).map((p, i) => ({ ...p, position: i + 1 })) : g?.rows ?? board.rows.map((r) => ({ position: r.position, userId: r.userId, username: r.username, avatar: r.avatar, totalViews: r.totalViews, gained: r.viewsGained ?? 0, perDay: r.viewsGained ?? 0, mine: Boolean(r.userId && r.userId === board.me?.userId) })))
    .slice().sort((a, b) => (by === 'gain' ? b.gained - a.gained : a.position - b.position));
  const mineAt = rows.findIndex((r) => r.mine);
  const ranked = rows.map((r, i) => ({ r, n: by === 'gain' ? i + 1 : r.position }));
  const shown = ranked.filter(({ r }) => (!only || r.mine || followed.has(r.username.toLowerCase())) && r.username.toLowerCase().includes(q.trim().replace(/^@/, '').toLowerCase()));
  return (
    <div className="space-y-6">
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
        <Chip on={everyone} onClick={() => setPicked(null)}><Users /> Todas somadas</Chip>
        {boards.map((b) => (
          <Chip key={b.id} on={!everyone && b.id === c.id} onClick={() => setPicked(b.id)} className="pl-1.5"><CampaignPicture url={b.image} name={shortName(b.name)} className="size-7 rounded-full text-[12px]" /> {shortName(b.name)}</Chip>
        ))}
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(280px,4fr)_minmax(0,8fr)]">
        <div className="space-y-4 lg:sticky lg:top-6">
          {insights && (
            <div className="glass space-y-6 p-6">
              <Figure value={mineAt >= 0 ? `+${compact(rows[mineAt]!.gained)}` : '—'} label={everyone ? 'Você em todas' : `Você em ${shortName(c.name)}`} hint={mineAt >= 0 ? `${compact(rows[mineAt]!.perDay)} por dia` : undefined} />
              <Figure value={mineAt >= 0 ? `#${by === 'gain' ? mineAt + 1 : rows[mineAt]!.position}` : '—'} label={by === 'gain' ? 'Posição em views ganhas' : 'Posição no total'} hint={`de ${rows.length}`} />
              <Figure value={compact(insights.gains.account.views)} label={`Todas as campanhas, ${insights.gains.days} dias`} hint={`${compact(insights.gains.account.perDay)} por dia`} />
            </div>
          )}
          {g && !everyone && <p className="px-1.5 text-[13px] leading-[18px] text-foreground/50">{g.since ? `Ganhos desde ${new Date(g.since).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })}, ${decimal(g.days)} dias de leituras.` : `Ainda não há leitura tão antiga: usa o ganho diário da Viewx por ${Math.round(g.days)} dias.`}</p>}
        </div>
        <div className="min-w-0 space-y-3">
          <div className="flex flex-col gap-2.5 xl:flex-row">
            <Segments small label="Período" value={String(days)} onChange={(v) => onDays(Number(v))} options={GAINS.map(([value, label]) => ({ value: value as string, label }))} />
            <Segments small label="Ordem" value={by} onChange={setBy} options={[{ value: 'gain', label: 'Views ganhas' }, { value: 'total', label: 'Total' }]} />
          </div>
          <div className="flex items-center gap-2.5"><SearchField value={q} onChange={setQ} placeholder="Buscar clipador" className="flex-1" />{followed.size > 0 && <Chip on={only} onClick={() => setOnly((v) => !v)}><Star /> Acompanho</Chip>}</div>
          <ol className="glass p-2">
            {shown.slice(0, 60).map(({ r, n }) => {
              const all = everyone ? people.find((p) => p.username === r.username) : undefined;
              const prize = all ? all.prizes : c.prizes.find((p) => p.position === r.position)?.amount;
              return (
                <RankRow
                  key={`${r.position}-${r.username}`} rank={n} row={r} mine={r.mine} followed={followed.has(r.username.toLowerCase())} onOpen={() => onClipper(r.username)}
                  detail={[all ? count(all.places.length, 'campanha') : `#${r.position}`, `${compact(r.totalViews)} no total`, prize ? brl(prize) : null].filter(Boolean).join(' · ')}
                  trail={<span className="text-right"><span className={cn('block text-[15px] font-medium leading-[21px] tabular-nums', r.gained > 0 ? 'text-success' : 'text-foreground/50')}>+{compact(r.gained)}</span><span className="block text-[13px] leading-[18px] tabular-nums text-foreground/50">{compact(r.perDay)}/dia</span></span>}
                />
              );
            })}
            {!shown.length && <li className="py-10 text-center text-[15px] text-muted-foreground">Ninguém com esse nome.</li>}
          </ol>
        </div>
      </div>
    </div>
  );
}

const SPANS = [7, 15, 30, 60, 90];

export function Simulator({ data, insights, start }: { data: ViewxData; insights: Insights | null; start: string[] | null }) {
  const stats = insights?.stats;
  const [clips, setClips] = useState(decimal(Math.max(1, stats?.postsPerDay30 ?? 1)));
  const [each, setEach] = useState(String(Math.round(Math.max(100, stats?.viewsPerPost30 ?? 100))));
  const [days, setDays] = useState(30);
  const live = data.campaigns.filter((c) => insights?.advice.some((a) => a.campaignId === c.id));
  const [chosen, setChosen] = useState<string[]>(start ?? live.filter((c) => c.joined).map((c) => c.id));
  const [result, setResult] = useState<Simulation | null>(null);
  const [split, setSplit] = useState<Split | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const perDay = (Number(clips.replace(',', '.')) || 0) * (Number(each) || 0);
  const ids = chosen.join(',');

  useEffect(() => {
    let stop = false;
    const t = setTimeout(async () => {
      try {
        const r = await api.post<{ simulation: Simulation; split: Split | null }>('/api/viewx/simulate', { viewsPerDay: perDay, days, ...(ids ? { campaignIds: ids.split(',') } : {}) });
        if (!stop) { setResult(r.simulation); setSplit(r.split); setProblem(null); }
      } catch (err) {
        if (!stop) setProblem(describeError(err).message);
      }
    }, 350);
    return () => { stop = true; clearTimeout(t); };
  }, [perDay, days, ids]);

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(300px,5fr)_minmax(0,7fr)]">
      <Panel title="E se" className="space-y-5 p-5">
        <div className="grid grid-cols-2 gap-3">
          <Labelled label="Clipes por dia" htmlFor="sim-clips"><Input id="sim-clips" inputMode="decimal" value={clips} onChange={(e) => setClips(e.target.value.replace(/[^\d.,]/g, '').slice(0, 5))} /></Labelled>
          <Labelled label="Views por clipe" htmlFor="sim-each"><Input id="sim-each" inputMode="numeric" value={each} onChange={(e) => setEach(digits(e.target.value, 9))} /></Labelled>
        </div>
        <p className="px-1 text-[15px] leading-[21px] text-muted-foreground"><b className="font-semibold text-foreground">{compact(perDay)} views por dia.</b> {stats && `Hoje: ${decimal(stats.postsPerDay30)} clipes por dia com ${compact(stats.viewsPerPost30)} views cada.`}</p>
        <Segments small label="Por quantos dias" value={String(days)} onChange={(v) => setDays(Number(v))} options={SPANS.map((d) => ({ value: String(d), label: `${d} dias` }))} />
        <div className="space-y-2.5">
          <p className="px-1 text-[13px] font-medium text-muted-foreground">Dividido entre</p>
          <div className="flex flex-wrap gap-2">
            {live.map((c) => <Chip key={c.id} on={chosen.includes(c.id)} onClick={() => setChosen((l) => (l.includes(c.id) ? l.filter((x) => x !== c.id) : [...l, c.id]))} className="pl-1.5"><CampaignPicture url={c.image} name={shortName(c.name)} className="size-7 rounded-full text-[12px]" /> {shortName(c.name)}</Chip>)}
          </div>
          {!chosen.length && <p className="px-1 text-[13px] text-foreground/50">Nenhuma escolhida: conta as campanhas em que você está.</p>}
        </div>
      </Panel>
      <div className="min-w-0 space-y-4">
        {problem && <Status tone="warn">{problem}</Status>}
        {!result && !problem && <Skeleton className="h-52 rounded-2xl" />}
        {result && (
          <>
            <Panel title={`Em ${result.days} dias`} className="space-y-6 p-6">
              <p className={cn('text-[44px] font-semibold leading-[50px] tracking-[-0.035em] tabular-nums', result.earnings > 0 && 'text-success')}>{brl(result.earnings)}</p>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                <Figure value={compact(result.totalViews)} label="Views" />
                <Figure value={brl(result.later)} label="Pago depois" />
                <Figure value={brl(result.totalViews > 0 ? (result.earnings / result.totalViews) * 1000 : 0, true)} label="Por mil views" />
              </div>
            </Panel>
            {split && result.campaigns.length > 1 && <SplitCard split={split} data={data} title="A divisão que paga mais" />}
            {result.campaigns.map((run) => <Run key={run.campaignId} run={run} image={data.campaigns.find((c) => c.id === run.campaignId)?.image} />)}
          </>
        )}
      </div>
    </div>
  );
}

function Run({ run, image }: { run: CampaignRun; image?: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="glass space-y-3.5 p-[18px]">
      <CampaignHead image={image} name={run.name} detail={`${compact(run.viewsNow)} para ${compact(run.viewsAtEnd)} views${run.paidInWindow ? '' : ', pago depois do período'}`}>
        <span className="text-right"><span className="block text-[22px] font-semibold leading-7 tabular-nums text-tint">{run.position ? `#${run.position}` : '—'}</span><span className={cn('block text-[15px] tabular-nums', run.prize > 0 ? 'text-success' : 'text-foreground/50')}>{run.prize > 0 ? brl(run.prize) : 'Sem prêmio'}</span></span>
      </CampaignHead>
      {run.ladder.length > 0 && (
        <>
          <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)}>O que cada posição pede <ChevronDown className={cn('transition-transform', open && 'rotate-180')} /></Button>
          {open && (
            <ul className="well space-y-1 px-4 py-3 text-[15px] tabular-nums">
              {run.ladder.map((r) => <li key={r.position} className="flex items-center gap-3 py-0.5"><span className="w-9 text-muted-foreground">#{r.position}</span><span className="flex-1 text-success">{brl(r.prize)}</span><span className="text-right">{r.views <= 0 ? 'já está lá' : `+${compact(r.views)}, ${compact(r.perDay)}/dia`}</span></li>)}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

export function Goals({ data, insights, start, onSaved }: { data: ViewxData; insights: Insights | null; start: string | null; onSaved: () => Promise<void> }) {
  const goals: ViewxGoals = insights?.goals ?? {};
  const [monthly, setMonthly] = useState(goals.monthlyEarnings ? String(Math.round(goals.monthlyEarnings)) : '');
  const [daily, setDaily] = useState(goals.dailyViews ? String(Math.round(goals.dailyViews)) : '');
  const [positions, setPositions] = useState<Record<string, number>>({ ...(start ? { [start]: 1 } : {}), ...goals.positions });
  const [busy, setBusy] = useState(false);
  const campaigns = data.campaigns.filter((c) => c.model === 'LEADERBOARD' && (c.joined || c.id in positions) && insights?.advice.some((a) => a.campaignId === c.id));
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/api/viewx/goals', { monthlyEarnings: Number(monthly) || null, dailyViews: Number(daily) || null, positions });
      await onSaved();
      toast.success('Metas salvas');
    } catch (err) {
      toast.error(describeError(err).message);
    } finally {
      setBusy(false);
    }
  };
  /** One step up the ranking (-1) or down (+1); past the last paid place the goal goes away. */
  const step = (id: string, paid: number, by: -1 | 1) =>
    setPositions((all) => {
      const now = all[id];
      if (now == null) return by < 0 ? { ...all, [id]: Math.max(1, paid) } : all;
      if (now + by > Math.max(1, paid)) return Object.fromEntries(Object.entries(all).filter(([k]) => k !== id));
      return { ...all, [id]: Math.max(1, now + by) };
    });
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(300px,5fr)_minmax(0,7fr)]">
      <Panel title="Suas metas" className="space-y-5 p-5">
        <Labelled label="Ganhos por mês, em reais" htmlFor="goal-money"><Input id="goal-money" inputMode="numeric" value={monthly} onChange={(e) => setMonthly(digits(e.target.value, 9))} placeholder="3000" /></Labelled>
        <Labelled label="Views por dia" htmlFor="goal-views"><Input id="goal-views" inputMode="numeric" value={daily} onChange={(e) => setDaily(digits(e.target.value))} placeholder="50000" /></Labelled>
        <div className="space-y-1">
          <p className="px-4 text-[13px] font-medium text-muted-foreground">Posição para terminar</p>
          {campaigns.map((c) => {
            const target = positions[c.id];
            const prize = c.prizes.find((p) => p.position === target)?.amount;
            return (
              <div key={c.id} className="flex items-center gap-3 py-1.5">
                <CampaignPicture url={c.image} name={shortName(c.name)} className="size-10" />
                <div className="min-w-0 flex-1"><p className="truncate text-[15px] font-medium">{shortName(c.name)}</p>{prize && <p className="text-[13px] text-success">{brl(prize)}</p>}</div>
                <Button size="icon-sm" variant="secondary" aria-label={`Uma posição abaixo em ${shortName(c.name)}`} disabled={target == null} onClick={() => step(c.id, c.prizes.length, 1)}><Minus /></Button>
                <span className="w-9 text-center text-[17px] font-semibold tabular-nums text-tint">{target ? `#${target}` : '—'}</span>
                <Button size="icon-sm" variant="secondary" aria-label={`Uma posição acima em ${shortName(c.name)}`} disabled={target === 1} onClick={() => step(c.id, c.prizes.length, -1)}><Plus /></Button>
              </div>
            );
          })}
          {!campaigns.length && <p className="px-4 text-[15px] leading-[21px] text-muted-foreground">Entre numa campanha de ranking para mirar numa posição.</p>}
        </div>
        <Button size="lg" className="w-full" loading={busy} onClick={() => void save()}><Check /> Salvar metas</Button>
      </Panel>
      {insights?.progress.length ? (
        <div className="min-w-0 space-y-4 lg:pt-[42px]">{insights.progress.map((g) => <GoalCard key={`${g.kind}-${g.campaignId ?? ''}`} goal={g} />)}</div>
      ) : (
        <EmptyState icon={Star} title="Nenhuma meta ainda" description="Defina quanto quer ganhar por mês, as views por dia ou a posição para terminar numa campanha." />
      )}
    </div>
  );
}
