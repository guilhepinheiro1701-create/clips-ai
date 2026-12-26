'use client';

/**
 * Métricas: the views everything brought, per channel and per video, and on
 * the other side what was made to get them (clips, renders, scores).
 *
 * Every number comes from Viewx or from rows in the database; with nothing
 * to report the page says so instead of drawing an empty chart.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { BarChart3, Eye, Film, RefreshCw, Trophy, Unlock } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Chip, Figure, Panel, Segments, Status } from '@/components/glass';
import { Meter, Trend } from '@/components/glass/charts';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { Button } from '@/components/ui/button';
import { PlatformMark, dayAndTime } from '@/features/post/post-row';
import { platformHue, platformName } from '@/features/post/posts';
import { useSetting } from '@/features/settings/use-setting';
import { api, describeError } from '@/lib/client/api';
import type { Metrics, MetricsVideo } from '@/lib/metrics';
import { cn } from '@/lib/utils';
import { compact, count, listed, whole } from '@/lib/words';
import { Loading, Production } from './production';

const WINDOWS = [['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['0', 'Tudo']] as const;
type Window = (typeof WINDOWS)[number][0];
type Side = 'views' | 'production';

export function AnalyticsView() {
  const [side, setSide] = useState<Side>('views');
  return (
    <div className="space-y-6">
      <PageHeader title="Métricas" actions={<Segments label="O que medir" value={side} onChange={setSide} options={[{ value: 'views', label: 'Views', icon: Eye }, { value: 'production', label: 'Produção', icon: Film }]} />} />
      {side === 'views' ? <Views /> : <Production />}
    </div>
  );
}

function Views() {
  const [days, setDays] = useState<Window>('30');
  const [m, setM] = useState<Metrics | null>(null);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [beat, setBeat] = useState(0);
  const [youtubeAt, setYoutubeAt] = useState<string | null>(null);
  const stamp = useRef('');
  const load = useCallback(async (whole = true) => {
    try {
      const a = await api.get<{ metrics: Metrics | null; stamp: string; youtubeAt: string | null }>(`/api/metrics?days=${days}&live=1${!whole && stamp.current ? `&stamp=${encodeURIComponent(stamp.current)}` : ''}`);
      stamp.current = a.stamp;
      if (a.metrics) setM(a.metrics);
      setYoutubeAt(a.youtubeAt);
      setBeat((n) => n + 1);
      setError(null);
      return true;
    } catch (err) {
      setError(describeError(err));
      return false;
    }
  }, [days]);
  // Every second while the page shows, one question at a time; slower while the server is away.
  useEffect(() => {
    let stop = false;
    let t: ReturnType<typeof setTimeout>;
    let first = true;
    const turn = async () => {
      let ok = true;
      if (document.visibilityState === 'visible') {
        ok = await load(first);
        first &&= !ok;
      }
      if (!stop) t = setTimeout(() => void turn(), ok ? 1000 : 10_000);
    };
    void turn();
    return () => { stop = true; clearTimeout(t); };
  }, [load]);

  if (!m) return error ? <ErrorState title={error.title} message={error.message} onRetry={() => void load()} /> : <Loading />;
  const stale = String(m.days) !== days;
  return (
    <div className={cn('space-y-7 transition-opacity', stale && 'opacity-60')}>
      <div className="flex items-center gap-2.5">
        <Segments label="Período" value={days} onChange={setDays} options={WINDOWS.map(([value, label]) => ({ value, label }))} />
        <Button size="icon" variant="ghost" aria-label="Atualizar" onClick={() => void load()}><RefreshCw /></Button>
        <LiveDot beat={beat} off={error !== null} />
      </div>
      {error && <Status tone="warn">Mostrando o que havia antes. {error.message}</Status>}
      {m.total === 0 && !m.top.length ? (
        <EmptyState icon={BarChart3} title="Nenhuma view ainda" description="Conecte a Viewx para somar todas as redes, ou poste um clipe: os números aparecem aqui." action={<Button asChild><Link href="/viewx"><Trophy /> Abrir a Viewx</Link></Button>} />
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-[minmax(300px,5fr)_minmax(0,8fr)]">
            <Totals m={m} />
            <Panel title="Views por dia"><Trend points={m.daily.map((d) => ({ date: d.date, seen: d.views }))} format={compact} label="Views por dia" height={232} /></Panel>
          </div>
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(300px,5fr)_minmax(0,8fr)]">
            <Panel title="Por canal" className="space-y-5">
              {m.byChannel.map((c) => (
                <div key={c.platform} className="space-y-2">
                  <div className="flex items-baseline justify-between gap-3 text-[15px] font-medium leading-[21px]"><span>{platformName(c.platform)}</span><span className="tabular-nums">{whole(c.views)}</span></div>
                  <Meter value={c.share} hue={platformHue(c.platform)} />
                  <p className="text-[13px] leading-[18px] text-foreground/55">{Math.round(c.share * 100)}% das views{c.posts > 0 && ` · ${count(c.posts, 'vídeo')}`}</p>
                </div>
              ))}
            </Panel>
            <Top videos={m.top} />
          </div>
        </>
      )}
      <MoreNumbers />
      <p className="px-1.5 text-[13px] text-foreground/50">
        {m.sources.viewx ? `Viewx lida em ${dayAndTime(new Date(m.sources.viewx))}` : 'Conecte a Viewx para ver todas as redes'}
        {m.sources.clipforge > 0 && ` · ${count(m.sources.clipforge, 'post')} do ClipForge`}
        {youtubeAt && ` · YouTube lido às ${new Date(youtubeAt).toLocaleTimeString('pt-BR')}`}
      </p>
    </div>
  );
}

/** Blinks once for each answer of the server. */
function LiveDot({ beat, off }: { beat: number; off: boolean }) {
  return (
    <span className="ml-1 inline-flex items-center gap-2 text-[13px] text-foreground/60" title="O painel pergunta ao servidor a cada segundo">
      <span className="relative flex size-2.5">
        {!off && beat > 0 && <span key={beat} className="live-ring absolute inset-0 rounded-full bg-success" />}
        <span key={off ? 'off' : `dot${beat}`} className={cn('relative size-2.5 rounded-full', off ? 'bg-destructive' : 'live-dot bg-success')} />
      </span>
      {off ? 'Sem conexão' : 'Ao vivo'}
    </span>
  );
}

/** Networks that would tell more if the owner let them, and the way there. */
function MoreNumbers() {
  const { data } = useSetting<{ accounts: Array<{ platform: string; permissions: Array<{ granted: boolean }> }> }>('/api/analytics/access');
  const closed = data?.accounts.filter((a) => a.permissions.some((p) => !p.granted)) ?? [];
  if (!closed.length) return null;
  return (
    <div className="glass flex flex-wrap items-center justify-between gap-3 p-[18px]">
      <p className="min-w-0 flex-1 basis-64 text-[15px] leading-[21px]">Dá para ler mais números de {listed(closed.map((a) => platformName(a.platform)))}: retenção, alcance, público.</p>
      <Button asChild size="sm" variant="secondary"><Link href="/settings#social"><Unlock /> Liberar métricas</Link></Button>
    </div>
  );
}

function Totals({ m }: { m: Metrics }) {
  const change = m.previous ? ((m.total - m.previous) / m.previous) * 100 : null;
  return (
    <Panel title={m.days === 0 ? 'Total de views' : `Views em ${count(m.days, 'dia')}`} className="flex min-h-[272px] flex-col justify-between gap-6 p-6">
      <div>
        <p className="text-[44px] font-semibold leading-[52px] tracking-[-0.035em] text-tint"><AnimatedNumber value={m.total} countUp /></p>
        {change != null && <p className={cn('mt-1 text-[15px]', change >= 0 ? 'text-success' : 'text-destructive')}>{change >= 0 ? '▲' : '▼'} {Math.abs(change).toFixed(0)}% contra os {m.days} dias anteriores</p>}
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Figure value={compact(m.perDay)} label="Por dia" />
        <Figure value={whole(m.posts)} label="Posts" />
        <Figure value={compact(m.viewsPerPost)} label="Por post" />
      </div>
    </Panel>
  );
}

function Top({ videos }: { videos: MetricsVideo[] }) {
  const [channel, setChannel] = useState<string | null>(null);
  const channels = [...new Set(videos.map((v) => v.platform))];
  const shown = videos.filter((v) => !channel || v.platform === channel).slice(0, 25);
  return (
    <Panel title="Vídeos com mais views" className="p-3">
      {channels.length > 1 && (
        <div className="no-scrollbar flex gap-2 overflow-x-auto p-1.5 pb-3">
          <Chip on={!channel} onClick={() => setChannel(null)}>Todos</Chip>
          {channels.map((p) => <Chip key={p} on={channel === p} onClick={() => setChannel(p)}>{platformName(p)}</Chip>)}
        </div>
      )}
      {shown.length === 0 && <p className="py-10 text-center text-[15px] text-muted-foreground">Nenhum vídeo no período.</p>}
      <ol>{shown.map((v, i) => <li key={`${v.platform}-${v.url ?? v.clipId ?? i}`}><VideoRow rank={i + 1} v={v} /></li>)}</ol>
    </Panel>
  );
}

function VideoRow({ rank, v }: { rank: number; v: MetricsVideo }) {
  const campaign = v.campaign?.split(' - ').slice(1).join(' - ') || v.campaign;
  const title = v.title?.trim() || (campaign ? `Vídeo em ${campaign}` : `Vídeo no ${platformName(v.platform)}`);
  const facts = [platformName(v.platform), v.postedAt && new Date(v.postedAt).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }), v.title && campaign].filter(Boolean).join(' · ');
  const inner = (
    <>
      <span className="w-6 shrink-0 text-center text-[15px] tabular-nums text-muted-foreground">{rank}</span>
      <PlatformMark platform={v.platform} />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-[15px] font-medium leading-[21px]">{title}</span>
        <span className="block truncate text-[13px] leading-[18px] text-foreground/55">{facts}</span>
      </span>
      <span className="text-[17px] font-semibold tabular-nums">{compact(v.views)}</span>
    </>
  );
  const look = 'press flex items-center gap-3 rounded-xl px-2.5 py-2.5 hover:bg-foreground/[0.06]';
  if (v.url) return <a href={v.url} target="_blank" rel="noreferrer" className={look}>{inner}</a>;
  return v.clipId ? <Link href={`/clips/${v.clipId}`} className={look}>{inner}</Link> : <div className={look}>{inner}</div>;
}
