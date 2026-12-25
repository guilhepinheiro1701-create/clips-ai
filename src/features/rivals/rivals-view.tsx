'use client';

/**
 * Concorrentes: the channels the owner follows, which of their videos took
 * off, and what those share. Everything is measured against each channel's own
 * usual, so a small channel's hit counts as much as a big one's.
 */
import { useCallback, useEffect, useState } from 'react';
import { Flame, Lightbulb, RefreshCw, Search, Swords, UserPlus, Users } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Chip, Panel, Row, Segments, Status } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Loading } from '@/features/analytics/production';
import { platformName } from '@/features/post/posts';
import { Avatar } from '@/features/viewx/parts';
import { api, describeError } from '@/lib/client/api';
import type { RatedVideo, RivalCard, RivalReport } from '@/lib/rivals/types';
import { cn } from '@/lib/utils';
import { compact, count } from '@/lib/words';
import { AddDialog, RivalDialog, Traits, VideoRow, ago, maybe, times } from './parts';
import { Finder } from './search';

const WINDOWS = [['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias']] as const;
type Side = 'videos' | 'channels' | 'patterns' | 'search';
const SORTS = {
  outlier: ['Acima do normal', (v: RatedVideo) => v.outlier], viewsPerHour: ['Subindo agora', (v: RatedVideo) => v.viewsPerHour], views: ['Mais vistos', (v: RatedVideo) => v.views], newest: ['Novos', (v: RatedVideo) => (v.publishedAt ? Date.parse(v.publishedAt) : null)],
} as const;
type Sort = keyof typeof SORTS;

export function RivalsView({ open: first }: { open: string | null }) {
  const [side, setSide] = useState<Side>('videos');
  const [days, setDays] = useState<(typeof WINDOWS)[number][0]>('30');
  const [r, setR] = useState<RivalReport | null>(null);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [open, setOpen] = useState(first);
  const [adding, setAdding] = useState(false);
  const [reading, setReading] = useState(false);
  const load = useCallback(async () => {
    try { setR(await api.get<RivalReport>(`/api/rivals?days=${days}`)); setError(null); } catch (err) { setError(describeError(err)); }
  }, [days]);
  useEffect(() => { void load(); }, [load]);
  const readNow = async () => {
    setReading(true);
    try { await api.post('/api/rivals/read', {}); } catch (err) { setError(describeError(err)); }
    await load();
    setReading(false);
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Concorrentes" actions={<><Button size="icon" variant="ghost" aria-label="Ler todos agora" loading={reading} onClick={() => void readNow()}>{!reading && <RefreshCw />}</Button><Button onClick={() => setAdding(true)}><UserPlus /> Seguir canal</Button></>} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segments label="O que ver" value={side} onChange={setSide} options={[{ value: 'videos', label: 'Em alta', icon: Flame }, { value: 'channels', label: 'Canais', icon: Users }, { value: 'patterns', label: 'Padrões', icon: Lightbulb }, { value: 'search', label: 'Pesquisar', icon: Search }]} />
        {side !== 'search' && <Segments small label="Período" value={days} onChange={setDays} options={WINDOWS.map(([value, label]) => ({ value, label }))} />}
      </div>
      {error && r && <Status tone="warn">Mostrando o que havia antes. {error.message}</Status>}
      {side === 'search' ? <Finder onFollowed={() => void load()} />
        : !r ? (error ? <ErrorState title={error.title} message={error.message} onRetry={() => void load()} /> : <Loading />)
        : !r.rivals.length ? <EmptyState icon={Swords} title="Ninguém para seguir ainda" description="Siga os canais que disputam o seu público. ClipForge mostra o que emplacou neles e o que esses vídeos têm em comum." action={<Button onClick={() => setAdding(true)}><UserPlus /> Seguir canal</Button>} />
        : (
          <div className={cn('transition-opacity', String(r.days) !== days && 'opacity-60')}>
            {side === 'videos' && <Videos videos={r.videos} />}
            {side === 'channels' && <Channels r={r} onOpen={setOpen} />}
            {side === 'patterns' && <Patterns r={r} />}
            <p className="mt-6 px-1.5 text-[13px] text-foreground/50">Lido {ago(r.lastReadAt)}. ClipForge lê sozinho a cada 6 horas.</p>
          </div>
        )}
      {open && <RivalDialog key={open} id={open} days={Number(days)} onClose={() => setOpen(null)} onChanged={() => void load()} />}
      {adding && <AddDialog onClose={() => setAdding(false)} onAdded={() => { setAdding(false); void load(); }} />}
    </div>
  );
}

function Videos({ videos }: { videos: RatedVideo[] }) {
  const [sort, setSort] = useState<Sort>('outlier');
  const [platform, setPlatform] = useState<string | null>(null);
  const platforms = [...new Set(videos.map((v) => v.platform))];
  const of = SORTS[sort][1];
  const shown = videos.filter((v) => (!platform || v.platform === platform) && of(v) !== null).sort((a, b) => of(b)! - of(a)!).slice(0, 60);
  return (
    <Panel bare className="space-y-3">
      <div className="no-scrollbar flex gap-2 overflow-x-auto">
        {(Object.keys(SORTS) as Sort[]).map((s) => <Chip key={s} on={sort === s} onClick={() => setSort(s)}>{SORTS[s][0]}</Chip>)}
        {platforms.length > 1 && platforms.map((p) => <Chip key={p} on={platform === p} onClick={() => setPlatform(platform === p ? null : p)}>{platformName(p)}</Chip>)}
      </div>
      <div className="glass grid grid-cols-1 gap-x-4 p-2 lg:grid-cols-2">
        {shown.map((v) => <VideoRow key={`${v.rivalId}-${v.videoId}`} v={v} />)}
        {!shown.length && <p className="px-3 py-8 text-[15px] text-muted-foreground lg:col-span-2">{sort === 'viewsPerHour' ? 'O ritmo aparece depois da segunda leitura.' : 'Nada para mostrar neste período.'}</p>}
      </div>
    </Panel>
  );
}

function Channels({ r, onOpen }: { r: RivalReport; onOpen: (id: string) => void }) {
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,8fr)_minmax(300px,5fr)]">
      <Panel title={count(r.rivals.length, 'canal', 'canais')} className="p-2">
        {r.rivals.map((c) => <Channel key={c.id} c={c} mine={r.mine.find((m) => m.platform === c.platform)?.usualViews ?? null} onOpen={() => onOpen(c.id)} />)}
      </Panel>
      <div className="space-y-6">
        <Panel title="Você no período" className="space-y-4">
          {r.mine.map((m) => <div key={m.platform} className="flex items-baseline justify-between gap-3"><span className="text-[15px] font-medium">{platformName(m.platform)}</span><span className="text-right text-[13px] text-muted-foreground">{maybe(m.usualViews)} views normais · {m.postsPerWeek.toLocaleString('pt-BR')} por semana</span></div>)}
          {!r.mine.length && <p className="text-[15px] text-muted-foreground">Nenhum post seu neste período.</p>}
        </Panel>
        <Panel title="O que cada rede mostra" className="space-y-3">
          {r.networks.map((n) => <div key={n.platform}><Status tone={n.ready ? 'good' : 'warn'}>{platformName(n.platform)}{n.why && `: ${n.why.charAt(0).toLowerCase()}${n.why.slice(1)}`}</Status></div>)}
          <div><Status>Facebook: a Meta só libera páginas de outros depois de uma análise do app.</Status></div>
        </Panel>
      </div>
    </div>
  );
}

function Channel({ c, mine, onOpen }: { c: RivalCard; mine: number | null; onOpen: () => void }) {
  const against = mine && c.usualViews ? c.usualViews / mine : null;
  return (
    <Row
      onClick={onOpen} lead={<Avatar url={c.avatarUrl} name={c.name} className="size-11 text-[15px]" />} title={c.name}
      detail={c.error ? <span className="text-warning">{c.error}</span> : [platformName(c.platform), c.followers !== null && `${compact(c.followers)} seguidores`, c.postsPerWeek !== null && `${c.postsPerWeek.toLocaleString('pt-BR')} posts por semana`].filter(Boolean).join(' · ')}
      trail={<span className="shrink-0 text-right"><span className="block text-[15px] font-medium tabular-nums">{maybe(c.usualViews)}</span><span className="block text-[13px] text-foreground/50">{against ? `${times(against)} o seu` : 'por vídeo'}</span></span>}
    />
  );
}

function Patterns({ r }: { r: RivalReport }) {
  const i = r.insights;
  return (
    <div className="space-y-5">
      <p className="max-w-2xl px-1.5 text-[15px] leading-[22px] text-muted-foreground">Cada vídeo é comparado com o normal do próprio canal: 2x é o dobro. O que aparece apagado tem menos de 5 vídeos e é só um indício.</p>
      <div className="grid items-start gap-6 md:grid-cols-2 xl:grid-cols-3">
        <Traits title="Assuntos que você não usou" list={r.gaps} note="Palavras que rendem para eles e não estão nos seus títulos." />
        <Traits title="Palavras que puxam" list={i.words} />
        <Traits title="Horários" list={i.hours} />
        <Traits title="Dias da semana" list={i.weekdays} />
        <Traits title="Duração" list={i.durations} />
        <Traits title="Tamanho do título" list={i.titleLengths} />
        <Traits title="Hashtags" list={i.hashtags} />
      </div>
      {i.videos < 10 && <Status>São poucos vídeos ainda. Siga mais canais ou aumente o período.</Status>}
    </div>
  );
}
