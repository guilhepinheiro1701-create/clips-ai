'use client';

/** The pieces the Viewx page is made of: pictures, advice, rankings, goals. */
import { useState } from 'react';
import { ExternalLink, Star, TrendingUp } from 'lucide-react';
import { Figure, Status, type Tone } from '@/components/glass';
import { Meter } from '@/components/glass/charts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { CampaignOutlook } from '@/lib/viewx/forecast';
import type { Advice, GoalProgress, Verdict } from '@/lib/viewx/insights';
import type { ViewxBoard, ViewxCampaign, ViewxRankRow } from '@/lib/viewx/types';
import { cn } from '@/lib/utils';
import { brl, compact, count, whole } from '@/lib/words';

/** "Campeonato de Cortes - Lumo" is Lumo everywhere but on Viewx. */
export const shortName = (name: string) => name.split(' - ').slice(1).join(' - ').trim() || name;

export const VERDICT: Record<Verdict, [string, Tone]> = { join: ['Vale entrar', 'good'], stay: ['Fique', 'accent'], leave: ['Vale sair', 'bad'], skip: ['Ignore', 'quiet'] };

function Picture({ url, name, className }: { url: string | null | undefined; name: string; className: string }) {
  const [bad, setBad] = useState(false);
  return (
    <span className={cn('relative grid shrink-0 place-items-center overflow-hidden bg-foreground/[0.08] font-medium text-foreground/50', className)} aria-hidden>
      {name.replace(/^@/, '').trim().charAt(0).toUpperCase()}
      {/* eslint-disable-next-line @next/next/no-img-element -- Viewx's own picture addresses */}
      {url && !bad && <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} className="absolute inset-0 size-full object-cover" />}
    </span>
  );
}
export const CampaignPicture = ({ url, name, className }: { url: string | null | undefined; name: string; className?: string }) => <Picture url={url} name={name} className={cn('size-12 rounded-xl text-[17px]', className)} />;
export const Avatar = ({ url, name, className }: { url: string | null | undefined; name: string; className?: string }) => <Picture url={url} name={name} className={cn('size-9 rounded-full text-[13px]', className)} />;

export function CampaignHead({ image, name, detail, children }: { image: string | null | undefined; name: string; detail?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3.5">
      <CampaignPicture url={image} name={shortName(name)} />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-[17px] font-medium leading-[22px]">{shortName(name)}</p>
        {detail && <p className="text-[13px] leading-[18px] text-muted-foreground">{detail}</p>}
      </div>
      {children}
    </div>
  );
}

export const prizeLine = (c: ViewxCampaign) => (c.model === 'CPM' ? (c.cpm ? `${brl(c.cpm.payRate, true)} por mil views` : null) : c.prizes[0] ? `1º leva ${brl(c.prizes[0].amount)} · ${c.prizes.length} pagos` : null);

/** One campaign with what to do about it. */
export function AdviceCard({ campaign: c, advice: a, onOpen }: { campaign: ViewxCampaign; advice?: Advice; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="glass-link flex w-full flex-col gap-4 p-[18px] text-left">
      <CampaignHead image={c.image} name={c.name} detail={prizeLine(c)} />
      <span className="flex flex-wrap gap-x-4 gap-y-1">
        {a && <Status tone={VERDICT[a.verdict][1]}>{VERDICT[a.verdict][0]}</Status>}
        {c.joined && <Status tone="accent">Você está dentro</Status>}
        {a && <span className="text-[13px] text-foreground/55">{a.daysLeft <= 1 ? 'Último dia' : `Faltam ${a.daysLeft} dias`}</span>}
      </span>
      {a && (
        <span className="well grid grid-cols-3 gap-3 p-3.5">
          <Small label="Previsto" value={brl(a.expected)} hint={a.position ? `termina em #${a.position}` : undefined} good={a.expected > 0} />
          <Small label="Por mil views" value={brl(a.perThousand, true)} />
          <Small label="Seu ritmo" value={`${compact(a.pace)}/dia`} hint={a.joined ? 'medido' : 'se entrar'} />
        </span>
      )}
      {a?.reasons[0] && <span className="line-clamp-2 text-[13px] leading-[18px] text-foreground/55">{a.reasons[0]}</span>}
    </button>
  );
}

export function Small({ label, value, hint, good }: { label: string; value: React.ReactNode; hint?: React.ReactNode; good?: boolean }) {
  return (
    <span className="block min-w-0">
      <span className="block text-[13px] leading-[18px] text-muted-foreground">{label}</span>
      <span className={cn('block truncate text-[17px] font-semibold leading-[23px] tabular-nums', good && 'text-success')}>{value}</span>
      {hint && <span className="block text-[12px] leading-4 text-foreground/50">{hint}</span>}
    </span>
  );
}

/** One clipper in a ranking. */
export function RankRow({ rank, row, mine, followed, detail, trail, onOpen }: { rank: number; row: { username: string; avatar: string | null }; mine: boolean; followed?: boolean; detail: React.ReactNode; trail?: React.ReactNode; onOpen?: () => void }) {
  const inner = (
    <>
      <span className={cn('w-7 shrink-0 text-center text-[15px] tabular-nums', mine ? 'text-tint' : 'text-muted-foreground')}>{rank}</span>
      <Avatar url={row.avatar} name={row.username} className="size-10" />
      <span className="min-w-0 flex-1">
        <span className={cn('flex items-center gap-1.5 text-[15px] font-medium leading-[21px]', mine && 'text-tint')}><span className="truncate">@{row.username}{mine && ', você'}</span>{followed && <Star className="size-3.5 shrink-0 fill-current text-tint" aria-label="Você acompanha" />}</span>
        <span className="block truncate text-[13px] leading-[18px] text-foreground/55">{detail}</span>
      </span>
      {trail}
    </>
  );
  const look = cn('flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left', mine && 'bg-primary/15');
  return <li>{onOpen ? <button type="button" onClick={onOpen} className={cn(look, 'transition-colors hover:bg-foreground/[0.05]')}>{inner}</button> : <div className={look}>{inner}</div>}</li>;
}

const PACE: Record<CampaignOutlook['paceSource'], string> = {
  history: 'Os ritmos vêm das últimas leituras.',
  viewsGained: 'Os ritmos usam o ganho diário da Viewx até haver mais leituras.',
  share: 'Seu ritmo aqui é estimado pelas suas views diárias.',
  none: 'Seu ritmo aqui é estimado pelas suas views diárias.',
};

/** Everything about one campaign: advice, rules, its ranking, and where to go from it. */
export function CampaignDialog({ campaign: c, advice: a, outlook, board, onClose, onSimulate, onGoal, onClipper }: {
  campaign: ViewxCampaign; advice?: Advice; outlook?: CampaignOutlook; board?: ViewxBoard; onClose: () => void; onSimulate: () => void; onGoal: () => void; onClipper: (username: string) => void;
}) {
  const me = board?.me;
  const isMe = (r: ViewxRankRow) => Boolean(me?.userId && r.userId === me.userId);
  const rows = board?.rows.slice(0, 30) ?? [];
  const line = (r: ViewxRankRow) => [`${compact(r.totalViews)} views`, r.viewsGained ? `+${compact(r.viewsGained)}` : null, r.posts ? count(r.posts, 'post') : null].filter(Boolean).join(' · ');
  const prize = (r: ViewxRankRow) => {
    const p = c.prizes.find((x) => x.position === r.position)?.amount;
    return p ? <span className="text-[15px] tabular-nums text-success">{brl(p)}</span> : null;
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader><div className="flex items-center gap-4"><CampaignPicture url={c.image} name={shortName(c.name)} className="size-16 text-[22px]" /><div className="min-w-0 text-left"><DialogTitle>{shortName(c.name)}</DialogTitle><DialogDescription>{[c.model === 'CPM' ? 'Pago por view' : `Ranking com ${c.prizes.length} posições pagas`, people(c.participantCount)].filter(Boolean).join(' · ')}</DialogDescription></div></div></DialogHeader>
        <div className="-mx-1 max-h-[62dvh] space-y-5 overflow-y-auto px-1">
          {a && (
            <div className="space-y-2">
              <Status tone={VERDICT[a.verdict][1]} className="text-[15px]">{VERDICT[a.verdict][0]}. {a.expected > 0 ? `Cerca de ${brl(a.expected)}` : 'Sem prêmio'} com {compact(a.pace)} views por dia</Status>
              <ul className="space-y-1 pl-4 text-[15px] leading-[21px] text-muted-foreground">{a.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            </div>
          )}
          {outlook?.nextGoal && <p className="well p-4 text-[15px] leading-[21px]">Faltam <b className="font-semibold">{compact(outlook.nextGoal.views)} views</b> ({compact(outlook.nextGoal.perDay)}/dia) para o #{outlook.nextGoal.position}, {brl(outlook.nextGoal.prize)}.</p>}
          {(c.hashtags.length > 0 || c.mentions.length > 0) && <p className="text-[15px] leading-[21px] text-tint">{[...c.hashtags.map((h) => `#${h.replace(/^#/, '')}`), ...c.mentions.map((m) => `@${m.replace(/^@/, '')}`)].join(' ')}</p>}
          {c.budget && <p className="text-[15px] text-muted-foreground">Restam {brl(c.budget.remaining)} de {brl(c.budget.value)} do orçamento.</p>}
          <ol className="well p-1.5">
            {rows.map((r) => <RankRow key={`${r.position}-${r.username}`} rank={r.position} row={r} mine={isMe(r)} detail={line(r)} trail={prize(r)} onOpen={() => onClipper(r.username)} />)}
            {me && !rows.some(isMe) && <RankRow rank={me.position} row={me} mine detail={line(me)} trail={prize(me)} />}
            {!rows.length && !me && <li className="py-8 text-center text-[15px] text-muted-foreground">Nenhum ranking lido ainda.</li>}
          </ol>
          {outlook && <p className="text-[13px] text-foreground/50">{PACE[outlook.paceSource]}</p>}
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <Button variant="outline" onClick={onSimulate}><TrendingUp /> Simular</Button>
          <Button variant="outline" disabled={c.model !== 'LEADERBOARD'} onClick={onGoal}><Star /> Definir meta</Button>
          <Button asChild size="lg" className="col-span-2"><a href={`https://viewx.com.br/campanhas/${c.slug}`} target="_blank" rel="noreferrer"><ExternalLink /> Abrir na Viewx</a></Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Where a campaign the owner is in stands, and where it is heading. */
export function OutlookCard({ outlook: o, campaign: c, onOpen }: { outlook: CampaignOutlook; campaign?: ViewxCampaign; onOpen: () => void }) {
  const { low, base, high } = o.projected;
  return (
    <button type="button" onClick={onOpen} className="glass-link flex w-full flex-col gap-4 p-[18px] text-left">
      <CampaignHead image={c?.image} name={o.name} detail={o.prizeNow > 0 ? `${brl(o.prizeNow)} nesta posição` : 'Fora dos prêmios agora'}>
        <span className="text-[26px] font-semibold tracking-[-0.03em] tabular-nums text-tint">{o.position ? `#${o.position}` : '—'}</span>
      </CampaignHead>
      <Status tone={o.daysLeft <= 3 ? 'warn' : 'accent'}>{o.daysLeft <= 1 ? 'Último dia' : `Faltam ${o.daysLeft} dias`} · {compact(o.views)} views · {compact(o.pace)}/dia</Status>
      <span className="well grid grid-cols-3 gap-3 p-3.5">
        <Small label="Termina em" value={base.position ? `#${base.position}` : '—'} hint={`#${high.position ?? '?'} a #${low.position ?? '?'}`} />
        <Small label="Prêmio" value={brl(base.prize)} hint={`${brl(low.prize)} a ${brl(high.prize)}`} good={base.prize > 0} />
        <Small label="Views" value={compact(base.views)} />
      </span>
      {o.nextGoal && <span className="text-[13px] leading-[18px] text-muted-foreground">Mais {compact(o.nextGoal.views)} views ({compact(o.nextGoal.perDay)}/dia) para o #{o.nextGoal.position}, {brl(o.nextGoal.prize)}</span>}
      {!o.endsInWindow && <span className="text-[13px] leading-[18px] text-foreground/50">Termina depois deste período: não entra no lucro.</span>}
    </button>
  );
}

export function GoalCard({ goal: g }: { goal: GoalProgress }) {
  const money = g.kind === 'monthlyEarnings';
  const place = g.kind === 'position';
  const say = (n: number) => (money ? brl(n) : place ? (n > 0 ? `#${Math.round(n)}` : '—') : compact(n));
  return (
    <div className="glass space-y-3.5 p-[18px]">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[17px] font-medium leading-[22px]">{g.label}</p>
        <Status tone={g.onTrack ? 'good' : 'warn'} className="shrink-0">{g.onTrack ? 'No ritmo' : 'Atrás'}</Status>
      </div>
      <Meter value={g.progress} tone={g.onTrack ? 'good' : undefined} />
      <p className="flex justify-between gap-3 text-[13px] text-muted-foreground"><span>{place ? 'Agora' : 'Feito'} {say(g.current)}</span><span>Meta {say(g.target)}</span></p>
      {g.needPerDay != null && g.needPerDay > 0 && <p className="text-[15px] leading-[21px]">{money ? `Precisa de ${brl(g.needPerDay)} por dia` : `Precisa de ${compact(g.needPerDay)} views por dia`}</p>}
      {g.note && <p className="text-[13px] leading-[18px] text-foreground/55">{g.note}</p>}
    </div>
  );
}

export const Balance = ({ available, incoming, paid, minimum }: { available: number; incoming: number; paid: number; minimum: number | null }) => (
  <div className="glass grid grid-cols-2 gap-x-4 gap-y-6 p-6 sm:grid-cols-3">
    <Figure value={<span className="text-success">{brl(available)}</span>} label="Disponível" hint={minimum ? `Saque a partir de ${brl(minimum)}` : undefined} />
    <Figure value={brl(incoming)} label="A receber" />
    <Figure value={brl(paid)} label="Já pago" />
  </div>
);

export const people = (n: number | null) => (n ? `${whole(n)} clipadores` : null);
