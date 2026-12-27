'use client';

/**
 * Modos de postagem: who decides what goes out (src/lib/autopost.ts).
 *
 * Nothing changes until "Ligar" or "Salvar": first the panel shows exactly
 * what would be posted and when, because from then on it goes to the owner's
 * real accounts by itself.
 */
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CalendarClock, Hand, Plus, Rocket, ShieldCheck, X } from 'lucide-react';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { InlineError } from '@/components/common/error-state';
import { Chip, Labelled, Panel, Status } from '@/components/glass';
import { Choice, Slide, Toggle } from '@/components/glass/controls';
import { Gem } from '@/components/glass/pip';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useSetting } from '@/features/settings/use-setting';
import { DAILY_MOST, NETWORKS, type AutopostSettings, type Network, type PostingMode } from '@/lib/autopost';
import { api } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { count } from '@/lib/words';
import { PlatformMark, dayAndTime } from './post-row';
import { TT_PRIVACY, platformName } from './posts';

export interface AutopostState {
  settings: AutopostSettings;
  connected: string[];
  waiting: number;
  pace: Record<Network, { most: number; held: boolean }>;
  review: { approved: number; pending: number };
  next: Array<{ postId: string | null; clipId: string | null; title: string; platform: string; at: string }>;
  skipped: Array<{ clipId: string; platform: string; why: string }>;
}

export const MODE = {
  manual: { name: 'Manual', short: 'Só você posta', detail: 'Nada sai sozinho. Você escolhe clipe, rede e hora.', icon: Hand, hue: 252 },
  approved: { name: 'Regrado', short: 'Posta o que você aprovar', detail: 'Aprovou na Revisão, o clipe ganha o próximo horário livre em cada rede.', icon: ShieldCheck, hue: 150 },
  free: { name: 'Sem leis', short: 'Posta tudo, aprovado ou não', detail: 'Todo clipe pronto vai para a fila. Só fica de fora o que você mandou corrigir, arquivou ou cancelou.', icon: Rocket, hue: 20 },
} as const satisfies Record<PostingMode, unknown>;

const PATH = '/api/social/autopost';
const trialOf = (s: AutopostSettings) => `${PATH}?try=${encodeURIComponent(JSON.stringify({ mode: s.mode, platforms: s.platforms, times: s.times, tiktokPrivacy: s.tiktokPrivacy, includeOld: s.includeOld, autoRender: s.autoRender, minScore: s.minScore }))}`;

/** The mode that is on, as a link to change it. Quiet until known. */
export function ModeChip() {
  const { data } = useSetting<AutopostState>(PATH);
  if (!data) return null;
  const m = MODE[data.settings.mode];
  return <Button asChild variant="outline"><Link href="/settings#modes"><m.icon className={cn(data.settings.mode === 'free' && 'text-warning')} /> Modo {m.name}</Link></Button>;
}

export function ModesPane() {
  const { data, problem, busy, run } = useSetting<AutopostState>(PATH);
  const [draft, setDraft] = useState<AutopostSettings | null>(null);
  const [trial, setTrial] = useState<AutopostState | null>(null);
  const [time, setTime] = useState('');
  const [asking, setAsking] = useState(false);
  const turn = useRef(0);
  useEffect(() => { if (data) setDraft(data.settings); }, [data]);
  const changed = Boolean(data && draft && JSON.stringify(draft) !== JSON.stringify(data.settings));

  useEffect(() => {
    const mine = ++turn.current;
    setTrial(null);
    if (!draft || !changed || draft.mode === 'manual') return;
    const t = setTimeout(() => void api.get<AutopostState>(trialOf(draft)).then((r) => { if (mine === turn.current) setTrial(r); }).catch(() => {}), 350);
    return () => clearTimeout(t);
  }, [draft, changed]);

  if (problem) return <InlineError message={problem} />;
  if (!data || !draft) return <Skeleton className="h-96 rounded-2xl" />;
  const set = (change: Partial<AutopostSettings>) => setDraft({ ...draft, ...change });
  const on = draft.mode !== 'manual';
  const starting = on && draft.mode !== data.settings.mode;
  const save = () => void run(() => api.put<AutopostState>(PATH, draft), on ? `Modo ${MODE[draft.mode].name} ligado` : 'Modo Manual ligado').then((ok) => ok && setAsking(false));
  const list = changed ? (on ? trial?.next : []) : data.next;
  const most = (p: Network) => data.pace?.[p]?.most ?? DAILY_MOST[p];
  const held = draft.platforms.filter((p) => data.pace?.[p]?.held && draft.times.length > most(p));
  const over = draft.platforms.filter((p) => !held.includes(p) && draft.times.length > most(p));

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Modo de postagem">
        {(Object.keys(MODE) as PostingMode[]).map((id) => {
          const m = MODE[id];
          const picked = draft.mode === id;
          return (
            <button
              key={id} type="button" role="radio" aria-checked={picked} onClick={() => set({ mode: id })}
              className={cn('press flex items-start gap-3.5 rounded-2xl p-4 text-left sm:flex-col', picked ? 'bg-primary/15 shadow-[inset_0_0_0_1.5px_oklch(0.74_0.15_var(--hue))]' : 'bg-foreground/[0.06] hover:bg-foreground/10')}
            >
              <Gem icon={m.icon} hue={m.hue} size={44} />
              <span className="min-w-0">
                <span className="flex items-center gap-2 text-[17px] font-semibold leading-6">{m.name}{data.settings.mode === id && <Status tone="good">Ligado</Status>}</span>
                <span className="mt-1 block text-[13px] leading-[18px] text-muted-foreground">{m.detail}</span>
              </span>
            </button>
          );
        })}
      </div>

      {on && data.connected.length === 0 && <InlineError message="Nenhuma conta conectada. Conecte uma em Redes sociais primeiro." />}
      {on && (
        <Panel title="Quando e onde">
          <div className="space-y-6">
            <Labelled label="Horários de Brasília" hint={over.length ? `${over.map((p) => `${platformName(p)} até ${most(p)}`).join(', ')} por dia; o resto fica para o dia seguinte.` : `${count(draft.times.length, 'post')} por dia em cada rede.`}>
              <div className="flex flex-wrap items-center gap-2">
                {draft.times.map((t) => (
                  <button key={t} type="button" onClick={() => draft.times.length > 1 && set({ times: draft.times.filter((x) => x !== t) })} disabled={draft.times.length < 2} aria-label={`Tirar ${t}`} className="press flex h-11 items-center gap-2 rounded-full bg-primary/15 px-4 text-[15px] font-medium tabular-nums text-tint">
                    {t}{draft.times.length > 1 && <X className="size-4 opacity-70" />}
                  </button>
                ))}
                {draft.times.length < 8 && (
                  <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); if (/^\d\d:\d\d$/.test(time) && !draft.times.includes(time)) set({ times: [...draft.times, time].sort() }); setTime(''); }}>
                    <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Novo horário" className="h-11 w-[118px]" />
                    <Button type="submit" size="icon" variant="outline" aria-label="Adicionar horário" disabled={!time}><Plus /></Button>
                  </form>
                )}
              </div>
              {held.map((p) => (
                <p key={p} role="note" className="mt-3 rounded-2xl bg-warning/10 px-4 py-3 text-[13px] leading-[18px]">
                  <b className="font-semibold">{platformName(p)}: {count(most(p), 'post')} por dia por enquanto.</b> A maioria dos últimos vídeos quase não foi mostrada, sinal de que a rede acha que é post demais. Quando um passar de mil views, o ritmo sobe sozinho.
                </p>
              ))}
            </Labelled>
            <Labelled label="Redes">
              <div className="flex flex-wrap gap-2">
                {NETWORKS.map((p) => (
                  <Chip key={p} on={draft.platforms.includes(p)} disabled={!data.connected.includes(p)} onClick={() => set({ platforms: draft.platforms.includes(p) ? draft.platforms.filter((x) => x !== p) : NETWORKS.filter((x) => x === p || draft.platforms.includes(x)) })}>
                    {platformName(p)}{!data.connected.includes(p) && ' · sem conta'}
                  </Chip>
                ))}
              </div>
            </Labelled>
            {draft.platforms.includes('tiktok') && data.connected.includes('tiktok') && (
              <Labelled label="Quem vê no TikTok" >
                <Choice label="Quem vê no TikTok" value={draft.tiktokPrivacy} onChange={(tiktokPrivacy) => set({ tiktokPrivacy })} options={Object.entries(TT_PRIVACY).map(([value, label]) => ({ value, label }))} />
              </Labelled>
            )}
          </div>
        </Panel>
      )}

      {draft.mode === 'free' && (
        <Panel title="Limites do Sem leis">
          <Toggle title="Renderizar sozinho" detail="Clipes de projetos novos são renderizados, do mais bem avaliado para o menos, quando a fila esvazia." checked={draft.autoRender} onChange={(autoRender) => set({ autoRender })} />
          <Toggle title="Incluir clipes antigos" detail="Também posta o que já estava pronto antes de ligar o modo." checked={draft.includeOld} onChange={(includeOld) => set({ includeOld })} />
          <Slide className="pt-3" label="Nota mínima" value={draft.minScore} min={0} max={95} step={5} format={(v) => (v ? `${v} de 100` : 'Sem mínimo')} onChange={(minScore) => set({ minScore })} />
        </Panel>
      )}

      {on && (
        <Panel title={changed ? 'O que vai sair' : 'Na fila do modo'} trailing={list && list.length > 0 ? <span className="text-[13px] text-muted-foreground">{count(list.length, 'post')} em 7 dias</span> : undefined}>
          {!list ? <Skeleton className="h-28 rounded-xl" />
            : list.length === 0 ? <p className="text-[15px] leading-[21px] text-muted-foreground">{draft.mode === 'approved' ? 'Nenhum clipe aprovado esperando. Aprove na Revisão e ele aparece aqui.' : 'Nenhum clipe esperando. O próximo que ficar pronto entra aqui.'}</p>
            : (
              <ul className="max-h-[420px] space-y-1 overflow-y-auto">
                {list.slice(0, 40).map((x) => (
                  <li key={`${x.clipId}${x.platform}${x.at}`} className="flex min-h-12 items-center gap-3">
                    <PlatformMark platform={x.platform} />
                    <span className="min-w-0 flex-1 truncate text-[15px]">{x.title}</span>
                    <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{dayAndTime(new Date(x.at))}</span>
                  </li>
                ))}
              </ul>
            )}
          {!changed && list && list.length > 0 && <Button asChild variant="outline" className="mt-4"><Link href="/plano"><CalendarClock /> Mudar ou cancelar na Agenda</Link></Button>}
          {!changed && data.skipped.length > 0 && (
            <div className="mt-4 space-y-1.5 text-[13px] leading-[18px] text-muted-foreground">
              <p className="font-medium text-foreground">Não deu para agendar</p>
              {data.skipped.map((x) => <p key={`${x.clipId}${x.platform}`}><Link className="text-tint underline-offset-4 hover:underline" href={`/clips/${x.clipId}`}>{platformName(x.platform)}</Link>: {x.why}</p>)}
            </div>
          )}
        </Panel>
      )}

      {changed && (
        <div className="glass-float sticky bottom-4 z-10 flex rounded-2xl lg:mr-20 flex-wrap items-center justify-end gap-2 p-3 max-lg:bottom-28">
          <Button variant="ghost" onClick={() => setDraft(data.settings)} disabled={busy}>Descartar</Button>
          <Button onClick={() => (on ? setAsking(true) : save())} disabled={busy || (on && !draft.platforms.length)}>{starting ? `Ligar o ${MODE[draft.mode].name}` : on ? 'Salvar' : 'Voltar ao Manual'}</Button>
        </div>
      )}
      <ConfirmDialog
        open={asking} onOpenChange={setAsking} loading={busy} onConfirm={save}
        title={starting ? `Ligar o ${MODE[draft.mode].name}?` : 'Salvar as mudanças?'}
        description={`${trial?.next.length ? `${count(trial.next.length, 'post')} ${trial.next.length === 1 ? 'entra' : 'entram'} na Agenda agora. ` : 'Nada entra na Agenda agora. '}Depois disso, ${draft.mode === 'free' ? 'todo clipe pronto é postado nas suas contas sem você ver antes' : 'cada clipe que você aprovar é postado nas suas contas sem outro clique'}. O primeiro sai no mínimo 30 minutos depois de agendado.`}
        confirmLabel={starting ? 'Ligar' : 'Salvar'}
      />
    </div>
  );
}
