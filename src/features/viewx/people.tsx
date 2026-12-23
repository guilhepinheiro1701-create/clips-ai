'use client';

/** The people on the leaderboards: one clipper against the owner, who the owner follows, and the best use of their views. */
import { useEffect, useState } from 'react';
import { Scale, Star, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { Figure, Panel, Row, Status } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { api, describeError } from '@/lib/client/api';
import type { Clipper, ClipperCompare, Split } from '@/lib/viewx/clippers';
import type { ViewxData } from '@/lib/viewx/types';
import { cn } from '@/lib/utils';
import { brl, compact, count } from '@/lib/words';
import { Avatar, CampaignPicture, shortName } from './parts';

/** Follow or stop following, then read the report again. */
export async function follow(username: string, on: boolean, after: () => Promise<void>) {
  try {
    await api.put('/api/viewx/clipper', { username, follow: on });
    await after();
    toast.success(on ? `Acompanhando @${username}` : `@${username} saiu da sua lista`);
  } catch (err) {
    toast.error(describeError(err).message);
  }
}

/** Both people's views over the readings kept. Same scale, so the distance between the lines is the real one. */
function Race({ data }: { data: ClipperCompare }) {
  const points = data.curve.filter((p) => p.them != null || p.me != null);
  if (points.length < 2) return <p className="well p-4 text-[13px] leading-[18px] text-muted-foreground">A curva aparece depois de dois dias de leituras.</p>;
  const all = points.flatMap((p) => [p.them, p.me]).filter((n): n is number => n != null);
  const top = Math.max(...all, 1);
  const low = Math.min(...all);
  const from = low > top * 0.5 ? low * 0.95 : 0;
  const t0 = Date.parse(points[0]!.at);
  const span = Date.parse(points[points.length - 1]!.at) - t0 || 1;
  const line = (key: 'them' | 'me') => points.filter((p) => p[key] != null).map((p) => `${(((Date.parse(p.at) - t0) / span) * 100).toFixed(2)},${(100 - ((p[key]! - from) / (top - from || 1)) * 96).toFixed(2)}`).join(' ');
  const day = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' });
  return (
    <figure className="well p-4">
      <figcaption className="mb-3 flex gap-5 text-[13px] text-muted-foreground">
        <span className="flex items-center gap-2"><span className="h-[3px] w-4 rounded-full bg-foreground/60" />@{data.clipper.username}</span>
        {data.me && !data.clipper.mine && <span className="flex items-center gap-2"><span className="h-[3px] w-4 rounded-full bg-primary" />Você</span>}
      </figcaption>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-36 w-full overflow-visible" role="img" aria-label={`Views de @${data.clipper.username} de ${day(points[0]!.at)} até hoje`}>
        <polyline points={line('them')} fill="none" className="stroke-foreground/60" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {data.me && !data.clipper.mine && <polyline points={line('me')} fill="none" className="stroke-primary" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
      </svg>
      <p className="mt-2 flex justify-between text-[12px] text-foreground/50"><span>{day(points[0]!.at)}</span><span>Hoje</span></p>
    </figure>
  );
}

export function ClipperDialog({ username, days, data, onClose, onCampaign, onChanged }: { username: string; days: number; data: ViewxData; onClose: () => void; onCampaign: (id: string) => void; onChanged: () => Promise<void> }) {
  const [found, setFound] = useState<ClipperCompare | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let stop = false;
    api.get<ClipperCompare>(`/api/viewx/clipper?name=${encodeURIComponent(username)}&days=${days}`).then((r) => !stop && setFound(r)).catch((err) => !stop && setProblem(describeError(err).message));
    return () => { stop = true; };
  }, [username, days]);
  const c = found?.clipper;
  const me = found?.me;
  const toggle = async () => {
    if (!c) return;
    setBusy(true);
    await follow(c.username, !c.followed, onChanged);
    setFound((f) => f && { ...f, clipper: { ...f.clipper, followed: !c.followed } });
    setBusy(false);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <div className="flex items-center gap-4">
            <Avatar url={c?.avatar} name={username} className="size-16 text-[22px]" />
            <div className="min-w-0 text-left"><DialogTitle className="truncate">@{username}</DialogTitle><DialogDescription>{c ? `${count(c.places.length, 'campanha')} · ${brl(c.prizes)} em prêmios hoje` : 'Lendo os rankings'}</DialogDescription></div>
          </div>
        </DialogHeader>
        <div className="-mx-1 max-h-[58dvh] space-y-5 overflow-y-auto px-1">
          {problem && <Status tone="warn">{problem}</Status>}
          {!found && !problem && <Skeleton className="h-64 rounded-2xl" />}
          {found && c && (
            <>
              <div className="grid grid-cols-3 gap-3">
                <Figure value={`+${compact(c.gained)}`} label={`Views em ${count(days, 'dia')}`} hint={me && !c.mine ? `você +${compact(me.gained)}` : undefined} />
                <Figure value={compact(c.perDay)} label="Por dia" hint={me && !c.mine ? `você ${compact(me.perDay)}` : undefined} />
                <Figure value={compact(c.totalViews)} label="Total agora" hint={me && !c.mine ? `você ${compact(me.totalViews)}` : undefined} />
              </div>
              <Race data={found} />
              <Panel title="Onde compete" bare className="space-y-1">
                {c.places.map((p) => {
                  const campaign = data.campaigns.find((x) => x.id === p.campaignId);
                  const s = found.shared.find((x) => x.campaignId === p.campaignId);
                  const say = !s ? `${compact(p.totalViews)} views` : s.gap <= 0 ? `Você está ${compact(-s.gap)} views na frente` : `${compact(s.gap)} views na sua frente${s.daysToPass ? `, você passa em ${count(s.daysToPass, 'dia')}` : ''}`;
                  return (
                    <Row
                      key={p.campaignId} onClick={() => onCampaign(p.campaignId)} lead={<CampaignPicture url={campaign?.image} name={shortName(campaign?.name ?? '')} className="size-11" />}
                      title={shortName(campaign?.name ?? 'Campanha')} detail={say}
                      trail={<span className="shrink-0 text-right"><span className="block text-[17px] font-semibold tabular-nums text-tint">#{p.position}</span>{p.prize > 0 && <span className="block text-[13px] tabular-nums text-success">{brl(p.prize)}</span>}</span>}
                    />
                  );
                })}
              </Panel>
            </>
          )}
        </div>
        {c && !c.mine && (
          <Button size="lg" className="w-full" variant={c.followed ? 'outline' : 'default'} loading={busy} onClick={() => void toggle()}>{!busy && (c.followed ? <Star className="fill-current" /> : <UserPlus />)} {c.followed ? 'Acompanhando' : 'Acompanhar'}</Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The clippers the owner follows, each against the owner's own gain. */
export function Following({ clippers, days, onOpen, onFind }: { clippers: Clipper[]; days: number; onOpen: (username: string) => void; onFind: () => void }) {
  const list = clippers.filter((c) => c.followed && !c.mine);
  const me = clippers.find((c) => c.mine);
  return (
    <Panel title="Quem você acompanha" className="p-2.5" trailing={<Button size="sm" variant="ghost" onClick={onFind}><UserPlus /> Achar</Button>}>
      {list.map((c) => {
        const ahead = me ? c.gained - me.gained : 0;
        return (
          <Row
            key={c.username} onClick={() => onOpen(c.username)} lead={<Avatar url={c.avatar} name={c.username} className="size-11 text-[15px]" />} title={`@${c.username}`}
            detail={me ? (ahead > 0 ? `${compact(ahead)} à sua frente` : `Você ganhou ${compact(-ahead)} a mais`) : count(c.places.length, 'campanha')}
            trail={<span className="shrink-0 text-right"><span className={cn('block text-[15px] font-medium tabular-nums', c.gained > 0 && 'text-success')}>+{compact(c.gained)}</span><span className="block text-[13px] text-foreground/50">em {count(days, 'dia')}</span></span>}
          />
        );
      })}
      {!list.length && <p className="px-3 py-5 text-[15px] leading-[21px] text-muted-foreground">Toque num clipador em Rankings e escolha Acompanhar. Ele aparece aqui, comparado com você.</p>}
    </Panel>
  );
}

/** How to divide the day's views so they pay the most. */
export function SplitCard({ split, data, onOpen, title = 'Onde pôr suas views' }: { split: Split; data: ViewxData; onOpen?: (id: string) => void; title?: string }) {
  const used = split.parts.filter((p) => p.share > 0);
  const more = split.earnings - split.even;
  if (!split.parts.length || split.viewsPerDay <= 0) return null;
  return (
    <Panel title={title} className="space-y-4 p-5">
      <div className="flex items-start justify-between gap-4">
        <Figure value={<span className="text-success">{brl(split.earnings)}</span>} label={`Com ${compact(split.viewsPerDay)} views por dia assim`} hint={more >= 1 ? `${brl(more)} a mais que dividir igual` : 'Igual a dividir por igual'} />
        <Scale className="size-5 shrink-0 text-foreground/40" aria-hidden />
      </div>
      {used.length > 0 && (
        <div className="flex h-3 gap-[3px] overflow-hidden rounded-full" aria-hidden>
          {used.map((p, i) => <span key={p.campaignId} className="h-full bg-primary" style={{ width: `${p.share * 100}%`, opacity: Math.max(0.3, 1 - i * 0.2) }} />)}
        </div>
      )}
      <div className="-mx-2">
        {split.parts.map((p) => {
          const c = data.campaigns.find((x) => x.id === p.campaignId);
          return (
            <Row
              key={p.campaignId} onClick={onOpen && (() => onOpen(p.campaignId))} lead={<CampaignPicture url={c?.image} name={shortName(p.name)} className="size-11" />} title={shortName(p.name)}
              detail={p.share > 0 ? `${Math.round(p.share * 100)}% · ${compact(p.viewsPerDay)} por dia${p.joined ? '' : ' · entrar'}` : 'Já garante sem views novas'}
              trail={<span className="shrink-0 text-right"><span className="block text-[15px] font-medium tabular-nums text-success">{brl(p.prize)}</span>{p.position && <span className="block text-[13px] tabular-nums text-foreground/50">#{p.position}</span>}</span>}
            />
          );
        })}
      </div>
      <p className="text-[13px] leading-[18px] text-foreground/50">Conta até cada campanha terminar, com todos no ritmo de hoje. É previsão, não garantia.</p>
    </Panel>
  );
}
