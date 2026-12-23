'use client';

/** The owner's own side of Viewx: every post sent to it, and every real earned. */
import { useMemo, useState } from 'react';
import { ExternalLink, Film, Wallet } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { Chip, Figure, Panel, Segments, Status, type Tone } from '@/components/glass';
import { Meter } from '@/components/glass/charts';
import { platformHue, platformName } from '@/features/post/posts';
import type { MoneyFlow } from '@/lib/viewx/clippers';
import type { ViewxData, ViewxSubmission } from '@/lib/viewx/types';
import { cn } from '@/lib/utils';
import { brl, compact, count } from '@/lib/words';
import { Balance, CampaignPicture, shortName } from './parts';

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }) : 'sem data');

const POST: Record<string, [string, Tone]> = { approved: ['Aprovado', 'good'], accepted: ['Aprovado', 'good'], active: ['Contando', 'good'], pending: ['Em análise', 'warn'], processing: ['Em análise', 'warn'], rejected: ['Recusado', 'bad'], denied: ['Recusado', 'bad'], removed: ['Removido', 'bad'], deleted: ['Removido', 'bad'] };
const postStatus = (s: string | null): [string, Tone] | null => (s ? (POST[s.toLowerCase()] ?? [s, 'quiet']) : null);

export function Posts({ data }: { data: ViewxData }) {
  const all = useMemo(() => data.account?.submissions ?? [], [data]);
  const [campaign, setCampaign] = useState<string | null>(null);
  const [network, setNetwork] = useState<string | null>(null);
  const [by, setBy] = useState<'views' | 'recent' | 'bad'>('views');
  const [more, setMore] = useState(30);
  const campaigns = data.campaigns.filter((c) => all.some((s) => s.campaignId === c.id));
  const networks = [...new Set(all.map((s) => s.platform).filter((p): p is string => Boolean(p)))];
  const scoped = all.filter((s) => (!campaign || s.campaignId === campaign) && (!network || s.platform === network));
  const bad = (s: ViewxSubmission) => postStatus(s.status)?.[1] === 'bad';
  const list = scoped.filter((s) => by !== 'bad' || bad(s)).sort((a, b) => (by === 'recent' ? (b.createdAt ?? '').localeCompare(a.createdAt ?? '') : b.views - a.views));
  const views = scoped.reduce((n, s) => n + s.views, 0);
  if (!all.length) return <EmptyState icon={Film} title="Nenhum post lido ainda" description={data.account ? 'Os posts que você enviar às campanhas aparecem aqui na próxima leitura.' : 'Conecte sua conta da Viewx para ver os posts que você enviou.'} />;
  return (
    <div className="space-y-5">
      <div className="glass grid grid-cols-3 gap-4 p-6">
        <Figure value={compact(scoped.length)} label="Posts" />
        <Figure value={compact(views)} label="Views" />
        <Figure value={compact(scoped.length ? views / scoped.length : 0)} label="Por post" />
      </div>
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
        {campaigns.map((c) => <Chip key={c.id} on={campaign === c.id} onClick={() => setCampaign(campaign === c.id ? null : c.id)} className="pl-1.5"><CampaignPicture url={c.image} name={shortName(c.name)} className="size-7 rounded-full text-[12px]" /> {shortName(c.name)}</Chip>)}
        {networks.length > 1 && networks.map((p) => <Chip key={p} on={network === p} onClick={() => setNetwork(network === p ? null : p)}><span className="size-2.5 rounded-full" style={{ background: `oklch(0.72 0.15 ${platformHue(p)})` }} /> {platformName(p)}</Chip>)}
      </div>
      <Segments small label="Ordem dos posts" value={by} onChange={setBy} options={[{ value: 'views', label: 'Mais views' }, { value: 'recent', label: 'Mais novos' }, { value: 'bad', label: 'Recusados', count: scoped.filter(bad).length }]} />
      <ol className="glass p-2">
        {list.slice(0, more).map((s) => {
          const c = data.campaigns.find((x) => x.id === s.campaignId);
          const status = postStatus(s.status);
          const inner = (
            <>
              <CampaignPicture url={c?.image} name={shortName(c?.name ?? s.platform ?? '')} className="size-11" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium leading-[21px]">{shortName(c?.name ?? 'Campanha encerrada')}</span>
                <span className="flex flex-wrap items-center gap-x-3 text-[13px] leading-[18px] text-muted-foreground">{s.platform ? platformName(s.platform) : 'Post'}, {day(s.createdAt)}{status && <Status tone={status[1]}>{status[0]}</Status>}</span>
              </span>
              <span className="shrink-0 text-right text-[15px] font-medium tabular-nums">{compact(s.views)}<span className="block text-[13px] font-normal text-foreground/50">views</span></span>
              {s.url && <ExternalLink className="size-4 shrink-0 text-foreground/40" aria-hidden />}
            </>
          );
          const look = 'flex items-center gap-3.5 rounded-xl px-3 py-2.5';
          return <li key={s.id}>{s.url && /^https?:/.test(s.url) ? <a href={s.url} target="_blank" rel="noreferrer" className={cn(look, 'transition-colors hover:bg-foreground/[0.05]')}>{inner}</a> : <div className={look}>{inner}</div>}</li>;
        })}
        {!list.length && <li className="py-10 text-center text-[15px] text-muted-foreground">{by === 'bad' ? 'Nenhum post recusado.' : 'Nenhum post com esses filtros.'}</li>}
      </ol>
      {list.length > more && <button type="button" onClick={() => setMore((n) => n + 30)} className="press mx-auto block rounded-full bg-foreground/[0.06] px-5 py-3 text-sm font-medium">Mostrar mais {Math.min(30, list.length - more)}</button>}
    </div>
  );
}

const EARNING: Record<string, [string, Tone]> = { paid: ['Pago', 'good'], approved: ['Liberado', 'accent'], pending_period: ['Espera o fim do período', 'warn'], pending_info: ['Falta um dado seu na Viewx', 'bad'], pending: ['Pendente', 'warn'], processing: ['Em andamento', 'warn'], completed: ['Concluído', 'good'], cancelled: ['Cancelado', 'quiet'], rejected: ['Recusado', 'bad'], failed: ['Falhou', 'bad'] };
const moneyStatus = (s: string): [string, Tone] => EARNING[s.toLowerCase()] ?? [s, 'quiet'];

export function Money({ data, money }: { data: ViewxData; money: MoneyFlow }) {
  const a = data.account;
  if (!a) return <EmptyState icon={Wallet} title="Conecte sua conta" description="Os ganhos e saques aparecem depois que você entra na Viewx." />;
  const top = Math.max(1, ...money.byMonth.map((m) => m.amount));
  const most = Math.max(1, ...money.byCampaign.map((c) => c.amount));
  const goal = a.balance.minimumWithdrawal;
  const picture = (name: string | null) => data.campaigns.find((c) => c.name === name || c.slug === name)?.image;
  const lines = [
    ...a.earnings.map((e) => ({ id: `e${e.id}`, at: e.createdAt, title: e.campaign ? shortName(e.campaign) : 'Ganho', image: picture(e.campaign), amount: e.amount, status: e.status, out: false })),
    ...a.withdrawals.map((w) => ({ id: `w${w.id}`, at: w.createdAt, title: 'Saque', image: null, amount: w.amount, status: w.status, out: true })),
  ].sort((x, y) => (y.at ?? '').localeCompare(x.at ?? ''));
  return (
    <div className="space-y-7">
      <Balance available={a.balance.available} incoming={a.balance.incoming} paid={a.balance.paid} minimum={goal} />
      {goal != null && a.balance.available < goal && (
        <div className="glass space-y-3 p-[18px]"><p className="text-[15px]">Faltam {brl(goal - a.balance.available)} para poder sacar</p><Meter value={a.balance.available / goal} /></div>
      )}
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Panel title="Por mês" className="p-6">
          <ol className="grid h-52 grid-cols-6 items-end gap-2">
            {money.byMonth.map((m) => (
              <li key={m.month} className="flex h-full flex-col items-center justify-end gap-2 text-center">
                <span className="text-[12px] tabular-nums text-muted-foreground">{m.amount > 0 ? brl(m.amount) : ''}</span>
                <span className={cn('w-full max-w-12 rounded-lg', m.amount > 0 ? 'bg-primary' : 'bg-foreground/[0.08]')} style={{ height: `${Math.max(2, (m.amount / top) * 68)}%` }} />
                <span className="text-[12px] text-foreground/60">{new Date(`${m.month}-15T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}</span>
              </li>
            ))}
          </ol>
        </Panel>
        <Panel title="Por campanha" className="space-y-4 p-5">
          {money.byCampaign.slice(0, 8).map((c) => (
            <div key={c.name} className="flex items-center gap-3.5">
              <CampaignPicture url={c.image} name={shortName(c.name)} className="size-11" />
              <div className="min-w-0 flex-1 space-y-2"><p className="flex justify-between gap-3 text-[15px]"><span className="truncate font-medium">{shortName(c.name)}</span><span className="tabular-nums text-success">{brl(c.amount)}</span></p><Meter value={c.amount / most} /></div>
            </div>
          ))}
          {!money.byCampaign.length && <p className="py-4 text-[15px] text-muted-foreground">Nenhum ganho ainda.</p>}
        </Panel>
      </div>
      {lines.length > 0 && (
        <Panel title="Extrato" className="p-2" trailing={<span className="text-[13px] text-foreground/50">{count(lines.length, 'movimento')}</span>}>
          <ol>
            {lines.slice(0, 40).map((l) => {
              const [word, tone] = moneyStatus(l.status);
              return (
                <li key={l.id} className="flex items-center gap-3.5 rounded-xl px-3 py-2.5">
                  {l.out ? <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-foreground/[0.08] text-foreground/60"><Wallet className="size-5" /></span> : <CampaignPicture url={l.image} name={l.title} className="size-11" />}
                  <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-medium leading-[21px]">{l.title}</span><span className="flex flex-wrap items-center gap-x-3 text-[13px] leading-[18px] text-muted-foreground">{day(l.at)}<Status tone={tone}>{word}</Status></span></span>
                  <span className={cn('shrink-0 text-[15px] font-medium tabular-nums', l.status === 'cancelled' ? 'text-foreground/50 line-through' : !l.out && 'text-success')}>{l.status === 'cancelled' ? '' : l.out ? '−' : '+'}{brl(l.amount)}</span>
                </li>
              );
            })}
          </ol>
        </Panel>
      )}
    </div>
  );
}
