'use client';

/** What was made: videos, clips, renders, scores, and how good the AI's picks turned out. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BarChart3, Plus } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { Figure, Panel, Poster, Row } from '@/components/glass';
import { Columns, dayName } from '@/components/glass/charts';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ScoreRing } from '@/features/projects/score-ring';
import { api, describeError } from '@/lib/client/api';
import { localFileUrl } from '@/lib/client/media';
import { cn, formatBytes, formatDuration } from '@/lib/utils';
import { count, highlightWord, whole } from '@/lib/words';

interface QualityNumbers {
  kept: number;
  rejected: number;
  trimmed: number;
  hitRate: number | null;
  topHitRate: number | null;
  edgeShiftSec: number | null;
}

interface AnalyticsData {
  hasData: boolean;
  quality?: { overall: QualityNumbers; byFamily: Record<string, QualityNumbers>; byMonth: Array<{ period: string } & QualityNumbers> };
  activity: { year: number; days: Array<{ date: string; count: number; level: number }> };
  summary: { projects: number; clips: number; rendered: number; exports: number; averageScore: number | null; bestScore: number | null; scoredClips: number; sourceMinutes: number; clipMinutes: number };
  monthly: { period: string; videosProcessed: number; clipsGenerated: number; clipsExported: number; minutesProcessed: number; renderSeconds: number; storageBytes: number };
  history: Array<{ period: string; videosProcessed: number; clipsGenerated: number; clipsExported: number; minutesProcessed: number }>;
  durationBuckets: Array<{ label: string; count: number }>;
  topClips: Array<{ id: string; title: string; thumbnailKey: string | null; start: number; end: number; score: { total: number; highlights: string[] } | null; project: { name: string } }>;
}

/** "2026-12" as "dez. 26". */
const monthName = (period: string) => (/^\d{4}-\d{2}$/.test(period) ? new Date(`${period}-15T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit', timeZone: 'UTC' }).replace(' de ', ' ') : period);

export function Production() {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.get<AnalyticsData>('/api/analytics'));
    } catch (err) {
      setError(describeError(err));
    }
  }, []);
  useEffect(() => void load(), [load]);
  if (error) return <ErrorState title={error.title} message={error.message} onRetry={() => void load()} />;
  if (!data) return <Loading />;
  if (!data.hasData) return <NothingMade />;
  const { summary, monthly, history, durationBuckets, topClips } = data;
  return (
    <div className="space-y-7">
      <Panel title="Desde o começo" className="grid grid-cols-2 gap-x-4 gap-y-6 p-6 lg:grid-cols-4">
        <Figure value={whole(summary.projects)} label="Vídeos processados" hint={`${whole(summary.sourceMinutes)} min de origem`} />
        <Figure value={whole(summary.clips)} label="Clipes feitos" hint={`${whole(summary.clipMinutes)} min de clipes`} />
        <Figure value={whole(summary.rendered)} label="Renderizados" hint={count(summary.exports, 'exportado')} />
        <Figure value={summary.averageScore?.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) ?? '—'} label="Nota média" hint={summary.bestScore != null ? `Melhor nota ${summary.bestScore.toFixed(0)}` : 'Nenhum clipe com nota'} />
      </Panel>
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Este mês" className="grid h-[calc(100%-42px)] grid-cols-2 content-between gap-x-4 gap-y-6 p-6 sm:grid-cols-3">
          <Figure value={whole(monthly.videosProcessed)} label="Vídeos" />
          <Figure value={whole(monthly.clipsGenerated)} label="Clipes" />
          <Figure value={whole(monthly.clipsExported)} label="Exportados" />
          <Figure value={formatDuration(monthly.renderSeconds)} label="Tempo de render" />
          <Figure value={formatBytes(monthly.storageBytes)} label="Espaço usado" />
        </Panel>
        <Panel title="Duração dos clipes">
          {durationBuckets.every((b) => b.count === 0) ? <p className="py-10 text-center text-[15px] text-muted-foreground">Nenhum clipe para medir ainda.</p> : <Columns data={durationBuckets.map((b) => ({ name: b.label, value: b.count }))} format={whole} label="Clipes por duração" />}
        </Panel>
      </div>
      {history.length > 1 && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel title="Vídeos por mês"><Columns data={history.map((h) => ({ name: monthName(h.period), value: h.videosProcessed }))} format={whole} label="Vídeos por mês" /></Panel>
          <Panel title="Clipes por mês"><Columns data={history.map((h) => ({ name: monthName(h.period), value: h.clipsGenerated }))} format={whole} label="Clipes por mês" /></Panel>
        </div>
      )}
      <Activity {...data.activity} />
      {data.quality && <Quality quality={data.quality} />}
      {topClips.length > 0 && (
        <Panel title="Melhores notas" className="grid p-2.5 lg:grid-cols-2">
          {topClips.map((c) => (
            <Row
              key={c.id} href={`/clips/${c.id}`} title={c.title || 'Clipe sem título'}
              lead={<Poster src={c.thumbnailKey ? localFileUrl(c.thumbnailKey) : null} className="h-16 w-10 rounded-lg" />}
              detail={<>{c.project.name} · {formatDuration(c.end - c.start)}{c.score?.highlights.length ? ` · ${c.score.highlights.slice(0, 2).map(highlightWord).join(', ')}` : ''}</>}
              trail={c.score && <ScoreRing score={c.score.total} size={42} strokeWidth={4} />}
            />
          ))}
        </Panel>
      )}
    </div>
  );
}

const SHADE = ['bg-foreground/[0.06]', 'bg-primary/30', 'bg-primary/50', 'bg-primary/75', 'bg-primary'];

/** Clips made each day of the year: a column a week, Sunday on top. */
function Activity({ year, days }: AnalyticsData['activity']) {
  const weeks = useMemo(() => {
    const by = new Map(days.map((d) => [d.date, d]));
    const out: Array<Array<{ date: string; count: number; level: number } | null>> = [];
    const day = new Date(Date.UTC(year, 0, 1));
    let week: (typeof out)[number] = Array.from({ length: day.getUTCDay() }, () => null);
    for (; day.getUTCFullYear() === year; day.setUTCDate(day.getUTCDate() + 1)) {
      const date = day.toISOString().slice(0, 10);
      week.push(by.get(date) ?? { date, count: 0, level: 0 });
      if (week.length === 7) { out.push(week); week = []; }
    }
    if (week.length) out.push(week);
    return out;
  }, [year, days]);
  const total = days.reduce((n, d) => n + d.count, 0);
  return (
    <Panel title={`Atividade em ${year}`} trailing={<span className="pb-1 text-[13px] text-foreground/55">{count(total, 'clipe')}</span>}>
      <div className="no-scrollbar flex gap-[3px] overflow-x-auto" role="img" aria-label={`${count(total, 'clipe')} feitos em ${year}`}>
        {weeks.map((w, i) => (
          <div key={i} className="grid min-w-3 flex-1 content-start gap-[3px]">
            {w.map((d, n) => (d ? <span key={d.date} title={`${dayName(d.date)}: ${count(d.count, 'clipe')}`} className={cn('aspect-square rounded-[4px]', SHADE[Math.min(4, d.level)])} /> : <span key={n} className="aspect-square" />))}
          </div>
        ))}
      </div>
    </Panel>
  );
}

const FAMILY: Record<string, string> = { video: 'Vídeos', shorts: 'Shorts de lives', long: 'Vídeos longos de lives' };
const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}%`);

/** How good the picks are, judged by what was done with them. */
function Quality({ quality }: { quality: NonNullable<AnalyticsData['quality']> }) {
  const all = quality.overall;
  const rows = [
    ...Object.entries(quality.byFamily).map(([family, n]) => ({ label: FAMILY[family] ?? family, ...n })),
    ...quality.byMonth.map((m) => ({ ...m, label: monthName(m.period) })),
  ];
  if (all.kept + all.rejected + all.trimmed === 0)
    return <Panel title="Acerto das sugestões"><p className="text-[15px] leading-[22px] text-muted-foreground">Renderize os clipes de que gostar e apague os outros. O acerto da IA aparece aqui.</p></Panel>;
  return (
    <Panel title="Acerto das sugestões" className="space-y-5 p-6">
      <div className="grid grid-cols-2 gap-x-4 gap-y-6 lg:grid-cols-4">
        <Figure value={pct(all.hitRate)} label="Aproveitados" hint="Renderizados, entre os julgados" />
        <Figure value={pct(all.topHitRate)} label="Aproveitados no top 5" hint="Dos 5 primeiros de cada projeto" />
        <Figure value={all.edgeShiftSec === null ? '—' : `${all.edgeShiftSec.toLocaleString('pt-BR')} s`} label="Ajuste nas pontas" hint="Quanto você move o corte" />
        <Figure value={whole(all.kept + all.rejected)} label="Julgados" hint={`${count(all.rejected, 'apagado')}, ${count(all.trimmed, 'ajustado')}`} />
      </div>
      {rows.length > 0 && (
        <div className="well overflow-x-auto px-4 py-1.5">
          <table className="w-full min-w-[30rem] text-[15px] tabular-nums">
            <thead><tr className="text-left text-[13px] text-foreground/55"><th className="py-2 pr-3 font-normal">Tipo ou mês</th><th className="py-2 pr-3 font-normal">Aproveitados</th><th className="py-2 pr-3 font-normal">Top 5</th><th className="py-2 pr-3 font-normal">Ajuste</th><th className="py-2 font-normal">Julgados</th></tr></thead>
            <tbody>{rows.map((r, i) => <tr key={`${r.label}-${i}`}><td className="py-2 pr-3 font-medium">{r.label}</td><td className="py-2 pr-3">{pct(r.hitRate)}</td><td className="py-2 pr-3">{pct(r.topHitRate)}</td><td className="py-2 pr-3">{r.edgeShiftSec === null ? '—' : `${r.edgeShiftSec.toLocaleString('pt-BR')} s`}</td><td className="py-2 text-muted-foreground">{r.kept + r.rejected}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

export function Loading() {
  return (
    <div className="space-y-7">
      <Skeleton className="h-[52px] w-80 max-w-full rounded-full" />
      <div className="grid gap-6 lg:grid-cols-[5fr_8fr]"><Skeleton className="h-72 rounded-2xl" /><Skeleton className="h-72 rounded-2xl" /></div>
      <div className="grid gap-6 lg:grid-cols-[5fr_8fr]"><Skeleton className="h-64 rounded-2xl" /><Skeleton className="h-96 rounded-2xl" /></div>
    </div>
  );
}

function NothingMade() {
  return <EmptyState icon={BarChart3} title="Nada para medir ainda" description="Processe o primeiro vídeo e esta página se enche de números de verdade." action={<Button asChild><Link href="/projects/new"><Plus /> Novo projeto</Link></Button>} />;
}
