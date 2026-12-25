'use client';

/** The pieces of Concorrentes: a video against its channel, a trait against the usual, one channel in full, a new one to follow. */
import { useEffect, useState } from 'react';
import { Bell, BellOff, ExternalLink, Trash2 } from 'lucide-react';
import { Chip, Figure, Labelled, Panel, Poster, Status } from '@/components/glass';
import { Meter, Trend } from '@/components/glass/charts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { platformName } from '@/features/post/posts';
import { Avatar } from '@/features/viewx/parts';
import { api, describeError } from '@/lib/client/api';
import { RIVAL_PLATFORMS, type Insight, type RatedVideo, type RivalCard, type RivalDetail, type RivalPlatform } from '@/lib/rivals/types';
import { cn } from '@/lib/utils';
import { compact, count } from '@/lib/words';

export const times = (n: number) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: n >= 10 ? 0 : 1 })}x`;
export const maybe = (n: number | null) => (n === null ? '–' : compact(n));

export function ago(iso: string | null): string {
  if (!iso) return 'sem data';
  const hours = (Date.now() - Date.parse(iso)) / 3_600_000;
  if (hours < 1) return 'agora há pouco';
  if (hours < 24) return `há ${Math.floor(hours)} h`;
  return hours < 24 * 60 ? `há ${count(Math.floor(hours / 24), 'dia')}` : new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function VideoRow({ v, named = true }: { v: RatedVideo; named?: boolean }) {
  const strong = (v.outlier ?? 0) >= 3;
  return (
    <a href={v.url} target="_blank" rel="noreferrer" className="press flex min-w-0 items-center gap-3.5 rounded-xl px-2.5 py-2 hover:bg-foreground/[0.06]">
      <Poster src={v.thumbnailUrl} className="h-[74px] w-[54px]" />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-[15px] font-medium leading-5">{v.title || 'Sem título'}</span>
        <span className="mt-0.5 block truncate text-[13px] leading-[18px] text-muted-foreground">{[named && v.rival, platformName(v.platform), ago(v.publishedAt)].filter(Boolean).join(' · ')}</span>
        <span className="block truncate text-[13px] leading-[18px] text-foreground/50">{[v.views !== null && `${compact(v.views)} views`, v.viewsPerHour !== null && `${compact(v.viewsPerHour)} por hora`, v.engagementPct !== null && `${v.engagementPct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% de engajamento`].filter(Boolean).join(' · ')}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className={cn('block text-[19px] font-semibold tabular-nums leading-6', strong ? 'text-tint' : 'text-foreground/70')}>{v.outlier === null ? '–' : times(v.outlier)}</span>
        <span className="block text-[12px] leading-4 text-foreground/50">do normal</span>
      </span>
    </a>
  );
}

/** One trait: each value's videos against the usual, best first. */
export function Traits({ title, list, note }: { title: string; list: Insight[]; note?: string }) {
  if (!list.length) return null;
  const top = Math.max(...list.map((i) => i.againstUsual), 1);
  return (
    <Panel title={title} className="space-y-3.5">
      {note && <p className="text-[13px] leading-[18px] text-muted-foreground">{note}</p>}
      {list.map((i) => (
        <div key={i.label} className={cn('space-y-1.5', i.weak && 'opacity-60')}>
          <div className="flex items-baseline justify-between gap-3 text-[15px] leading-5"><span className="min-w-0 truncate font-medium">{i.label}</span><span className="shrink-0 tabular-nums">{times(i.againstUsual)}<span className="ml-2 text-[13px] text-foreground/50">{count(i.videos, 'vídeo')}</span></span></div>
          <Meter value={i.againstUsual / top} />
        </div>
      ))}
    </Panel>
  );
}

/** Views won between one reading and the next. */
const daily = (h: RivalDetail['history']) => h.slice(1).flatMap((d, i) => (d.views !== null && h[i]!.views !== null ? [{ date: d.day, seen: Math.max(0, d.views - h[i]!.views!) }] : []));

export function RivalDialog({ id, days, onClose, onChanged }: { id: string; days: number; onClose: () => void; onChanged: () => void }) {
  const [found, setFound] = useState<RivalDetail | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let stop = false;
    api.get<RivalDetail>(`/api/rivals/${id}?days=${days}`).then((r) => !stop && setFound(r)).catch((err) => !stop && setProblem(describeError(err).message));
    return () => { stop = true; };
  }, [id, days]);
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    try { await work(); onChanged(); } catch (err) { setProblem(describeError(err).message); }
    setBusy(false);
  };
  const r = found?.rival;
  const points = found ? daily(found.history) : [];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div className="flex items-center gap-4">
            <Avatar url={r?.avatarUrl} name={r?.name ?? ''} className="size-16 text-[22px]" />
            <div className="min-w-0 text-left"><DialogTitle className="truncate">{r?.name ?? 'Concorrente'}</DialogTitle><DialogDescription className="truncate">{r ? `${platformName(r.platform)} · @${r.handle}` : 'Lendo os números'}</DialogDescription></div>
          </div>
        </DialogHeader>
        <div className="-mx-1 max-h-[60dvh] space-y-6 overflow-y-auto px-1">
          {problem && <Status tone="warn">{problem}</Status>}
          {!found && !problem && <Skeleton className="h-64 rounded-2xl" />}
          {r && found && (
            <>
              {r.error && <Status tone="warn">{r.error} Mostrando a última leitura, {ago(r.readAt)}.</Status>}
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <Figure value={maybe(r.usualViews)} label="Views normais por vídeo" />
                <Figure value={r.postsPerWeek === null ? '–' : r.postsPerWeek.toLocaleString('pt-BR')} label="Posts por semana" />
                <Figure value={maybe(r.followers)} label="Seguidores" hint={r.followersGained ? `${r.followersGained > 0 ? '+' : ''}${compact(r.followersGained)} em ${count(days, 'dia')}` : undefined} />
                <Figure value={maybe(r.totalViews)} label="Views do canal" hint={r.viewsGained ? `+${compact(r.viewsGained)} em ${count(days, 'dia')}` : undefined} />
              </div>
              {points.length > 1 && <Panel title="Views ganhas por dia"><Trend points={points} format={compact} label={`Views por dia de ${r.name}`} height={170} /></Panel>}
              <Panel title="Vídeos do período" className="p-2">
                {found.videos.slice(0, 30).map((v) => <VideoRow key={v.videoId} v={v} named={false} />)}
                {!found.videos.length && <p className="px-3 py-6 text-[15px] text-muted-foreground">Nenhum vídeo neste período.</p>}
              </Panel>
              <div className="grid gap-6 sm:grid-cols-2"><Traits title="Horários que rendem" list={found.insights.hours.slice(0, 5)} /><Traits title="Palavras que puxam" list={found.insights.words.slice(0, 5)} /></div>
            </>
          )}
        </div>
        {r && (leaving ? (
          <div className="space-y-3">
            <p className="text-[15px]">Parar de seguir {r.name}? O histórico guardado aqui é apagado.</p>
            <div className="flex gap-2"><Button variant="outline" className="flex-1" onClick={() => setLeaving(false)}>Voltar</Button><Button variant="destructive" className="flex-1" loading={busy} onClick={() => void act(async () => { await api.delete(`/api/rivals/${id}`); onClose(); })}>Parar de seguir</Button></div>
          </div>
        ) : (
          <div className="flex gap-2">
            <Button asChild className="min-w-0 flex-1"><a href={r.url} target="_blank" rel="noreferrer"><ExternalLink /> Abrir o canal</a></Button>
            <Button variant="outline" loading={busy} onClick={() => void act(async () => { const { rival } = await api.patch<{ rival: RivalCard }>(`/api/rivals/${id}`, { alerts: !r.alerts }); setFound((f) => f && { ...f, rival: { ...f.rival, alerts: rival.alerts } }); })}>{!busy && (r.alerts ? <Bell /> : <BellOff />)} {r.alerts ? 'Avisando' : 'Sem avisos'}</Button>
            <Button variant="ghost" size="icon" className="shrink-0" aria-label="Parar de seguir" onClick={() => setLeaving(true)}><Trash2 /></Button>
          </div>
        ))}
      </DialogContent>
    </Dialog>
  );
}

export function AddDialog({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [profile, setProfile] = useState('');
  const [platform, setPlatform] = useState<RivalPlatform>('youtube');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const link = /[/]|\.com/.test(profile);
  const add = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await api.post('/api/rivals', { profile, ...(link ? {} : { platform }) });
      onAdded();
    } catch (err) {
      setProblem(describeError(err).message);
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Seguir um concorrente</DialogTitle><DialogDescription>ClipForge lê o canal a cada 6 horas e avisa quando um vídeo emplaca.</DialogDescription></DialogHeader>
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <Labelled label="Link do perfil ou @" htmlFor="rival-profile"><Input id="rival-profile" value={profile} onChange={(e) => setProfile(e.target.value)} placeholder="youtube.com/@canal" autoFocus autoCapitalize="none" autoCorrect="off" /></Labelled>
          {!link && <Labelled label="Rede"><div className="flex flex-wrap gap-2">{RIVAL_PLATFORMS.map((p) => <Chip key={p} on={platform === p} onClick={() => setPlatform(p)}>{platformName(p)}</Chip>)}</div></Labelled>}
          {problem && <Status tone="bad">{problem}</Status>}
          <Button type="submit" size="lg" className="w-full" loading={busy} disabled={profile.trim().length < 2}>{busy ? 'Lendo o canal' : 'Seguir'}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
