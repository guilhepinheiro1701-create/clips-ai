'use client';

/** Lumi's drawings for plans, scripts, posts and choices, and the charts with more than one part. */
import { createContext, useContext } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, ChevronRight, Eye } from 'lucide-react';
import { UNIT, type Card } from '@/lib/agent/cards';
import { cn } from '@/lib/utils';
import { NETWORK } from './pictures';
import { CopyButton } from './words';

type Of<T extends Card['type']> = Extract<Card, { type: T }>;

/** Sends words as the owner's message; null while an answer is on its way. */
export const Say = createContext<((text: string) => void) | null>(null);

/** Far apart in hue and in lightness, so they also read in grey. */
const SERIES = ['oklch(0.86 0.14 85)', 'oklch(0.68 0.15 245)', 'oklch(0.76 0.15 350)', 'oklch(0.62 0.13 160)'];

export function Lines({ card: c }: { card: Of<'lines'> }) {
  const top = Math.max(1e-9, ...c.items.flatMap((r) => r.values.map((v) => v ?? 0)));
  const x = (i: number) => (i / Math.max(1, c.items.length - 1)) * 300;
  const y = (v: number) => 116 - (v / top) * 108;
  const last = (s: number) => [...c.items].reverse().find((r) => r.values[s] != null)?.values[s];
  return (
    <figure>
      <ul className="mb-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[13px]">{c.columns.map((n, s) => <li key={s} className="flex items-center gap-2"><span className="h-[3px] w-4 rounded-full" style={{ background: SERIES[s] }} aria-hidden />{n}{last(s) != null && <b className="font-semibold tabular-nums">{UNIT[c.unit](last(s)!)}</b>}</li>)}</ul>
      <svg viewBox="0 0 300 120" preserveAspectRatio="none" className="wipe h-40 w-full" role="img" aria-label={`${c.title}: ${c.columns.join(', ')}`}>
        {[0, 0.5, 1].map((k) => <line key={k} x1="0" x2="300" y1={y(top * k)} y2={y(top * k)} stroke="rgb(255 255 255 / .07)" vectorEffect="non-scaling-stroke" />)}
        {c.columns.map((_, s) => <polyline key={s} fill="none" stroke={SERIES[s]} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" points={c.items.flatMap((r, i) => (r.values[s] == null ? [] : [`${x(i).toFixed(1)},${y(r.values[s]!).toFixed(1)}`])).join(' ')} />)}
      </svg>
      <figcaption className="mt-1.5 flex justify-between text-[12px] text-foreground/50"><span>{c.items[0]!.name}</span><span>{c.items.at(-1)!.name}</span></figcaption>
    </figure>
  );
}

export function Funnel({ card: c }: { card: Of<'funnel'> }) {
  const top = c.items[0]?.value || 1;
  return (
    <ol className="space-y-1.5">
      {c.items.map((i, n) => {
        const kept = n ? i.value / (c.items[n - 1]!.value || 1) : null;
        return (
          <li key={n}>
            <div className="grow-mid mx-auto flex h-12 min-w-[5.5rem] items-center justify-center rounded-xl bg-primary px-3" style={{ width: `${Math.max(4, (i.value / top) * 100)}%`, background: `oklch(${Math.max(0.4, 0.62 - n * 0.06)} 0.12 var(--hue))` }}><b className="text-[17px] font-semibold tabular-nums">{UNIT[c.unit](i.value)}</b></div>
            <p className="mt-1 text-center text-[13px] leading-[18px] text-muted-foreground">{i.name}{kept !== null && <span className="text-foreground/50"> · {(kept * 100).toLocaleString('pt-BR', { maximumFractionDigits: kept < 0.1 ? 1 : 0 })}% do anterior</span>}</p>
          </li>
        );
      })}
    </ol>
  );
}

export function Gauge({ card: c }: { card: Of<'gauge'> }) {
  const round = Math.PI * 42;
  return (
    <ul className={cn('grid gap-5', c.items.length > 1 && 'grid-cols-2')}>
      {c.items.map((i, n) => {
        const part = Math.min(1, Math.max(0, i.value / i.max));
        return (
          <li key={n} className="flex flex-col items-center text-center">
            <span className="relative block w-full max-w-[180px]">
              <svg viewBox="0 0 100 56" className="w-full" aria-hidden>
                <path d="M8 50a42 42 0 0 1 84 0" fill="none" stroke="rgb(255 255 255 / .09)" strokeWidth="10" strokeLinecap="round" />
                {part > 0 && <path d="M8 50a42 42 0 0 1 84 0" fill="none" stroke="oklch(0.78 0.15 var(--hue))" strokeWidth="10" strokeLinecap="round" className="ring-in" strokeDasharray={`${part * round} ${round * 2}`} style={{ '--len': part * round } as React.CSSProperties} />}
              </svg>
              <b className="absolute inset-x-0 bottom-0 text-[20px] font-semibold leading-7 @md:text-[24px] tracking-[-0.02em] tabular-nums">{UNIT[c.unit](i.value)}</b>
            </span>
            <span className="mt-1.5 text-[15px] font-medium leading-5">{i.name}</span>
            <span className="text-[13px] leading-[18px] text-muted-foreground">{i.note ?? `de ${UNIT[c.unit](i.max)}`}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function Change({ card: c }: { card: Of<'change'> }) {
  return (
    <ul className="space-y-5">
      {c.items.map((i, n) => {
        const top = Math.max(i.before, i.now, 1e-9);
        const by = i.before ? (i.now - i.before) / i.before : null;
        const Icon = i.now === i.before ? ArrowRight : i.now > i.before ? ArrowUp : ArrowDown;
        return (
          <li key={n}>
            <div className="mb-2 flex items-center gap-3"><span className="min-w-0 flex-1 text-[15px] font-medium">{i.name}</span>{by !== null && <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2.5 py-1 text-[13px] font-semibold tabular-nums text-tint"><Icon className="size-3.5" strokeWidth={2.6} aria-label={i.now > i.before ? 'subiu' : i.now < i.before ? 'caiu' : 'igual'} />{Math.abs(by * 100).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%</span>}</div>
            {([['Antes', i.before, 'bg-foreground/25'], ['Agora', i.now, 'bg-primary']] as const).map(([name, v, look]) => (
              <div key={name} className="flex items-center gap-3 py-1 text-[13px]"><span className="w-11 shrink-0 text-muted-foreground">{name}</span><span className="min-w-0 flex-1"><span className={cn('grow-x block h-3 rounded-full', look)} style={{ width: `${Math.max(1.5, (v / top) * 100)}%` }} /></span><b className="shrink-0 text-right font-semibold tabular-nums">{UNIT[c.unit](v)}</b></div>
            ))}
          </li>
        );
      })}
    </ul>
  );
}

export function Timeline({ card: c }: { card: Of<'timeline'> }) {
  return (
    <ol>
      {c.items.map((i, n) => (
        <li key={n} className="relative pb-5 pl-7 last:pb-0">
          {n < c.items.length - 1 && <span className="absolute bottom-[-6px] left-[5px] top-4 w-[2px] rounded-full bg-foreground/10" aria-hidden />}
          <span className="absolute left-0 top-[4px] size-3 rounded-full bg-primary shadow-[0_0_0_4px_oklch(0.74_0.15_var(--hue)/0.18)]" aria-hidden />
          <span className="block text-[13px] font-medium leading-5 text-tint">{i.when}</span>
          <span className="block text-[15px] leading-[21px]">{i.text}</span>
          {i.note && <span className="mt-0.5 block text-[13px] leading-[18px] text-muted-foreground">{i.note}</span>}
        </li>
      ))}
    </ol>
  );
}

export function StepsCard({ card: c }: { card: Of<'steps'> }) {
  return (
    <ol className="space-y-4">
      {c.items.map((i, n) => (
        <li key={n} className="flex gap-3.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/15 text-[15px] font-semibold tabular-nums text-tint" aria-hidden>{n + 1}</span>
          <span className="min-w-0 flex-1 pt-1"><span className="block text-[15px] font-medium leading-6">{i.text}</span>{i.note && <span className="block text-[14px] leading-5 text-muted-foreground">{i.note}</span>}</span>
        </li>
      ))}
    </ol>
  );
}

export function Script({ card: c }: { card: Of<'script'> }) {
  return (
    <>
      <ol className="space-y-2">
        {c.items.map((i, n) => (
          <li key={n} className="well flex gap-3.5 px-3.5 py-3">
            <span className="w-[54px] shrink-0 pt-px text-[13px] font-semibold leading-5 tabular-nums text-tint">{i.when}</span>
            <span className="min-w-0 flex-1"><span className="block text-[15px] leading-[21px]">{i.text}</span>{i.note && <span className="mt-1.5 flex gap-1.5 text-[13px] leading-[18px] text-muted-foreground"><Eye className="mt-px size-4 shrink-0" aria-label="Na tela" />{i.note}</span>}</span>
          </li>
        ))}
      </ol>
      <CopyButton className="-ml-3 mt-2" label="Copiar roteiro" text={c.items.map((i) => `${i.when}  ${i.text}${i.note ? `\n[${i.note}]` : ''}`).join('\n\n')} />
    </>
  );
}

export function PostCard({ card: c }: { card: Of<'post'> }) {
  return (
    <>
      {c.platform && <p className="mb-2 text-[13px] font-medium text-tint">{NETWORK[c.platform] ?? c.platform}</p>}
      {c.text && <p className="text-[17px] font-semibold leading-6 [overflow-wrap:anywhere]">{c.text}</p>}
      {c.body && <p className="mt-2 whitespace-pre-line text-[15px] leading-6 text-foreground/85 [overflow-wrap:anywhere]">{c.body}</p>}
      {c.tags.length > 0 && <ul className="mt-3 flex flex-wrap gap-1.5">{c.tags.map((t, n) => <li key={n} className="rounded-full bg-primary/15 px-3 py-1 text-[13px] leading-5 text-tint">{t}</li>)}</ul>}
      <div className="-ml-3 mt-3 flex flex-wrap">
        {c.text && <CopyButton label="Título" text={c.text} />}
        <CopyButton label="Legenda e hashtags" text={[c.body, c.tags.join(' ')].filter(Boolean).join('\n\n')} />
      </div>
    </>
  );
}

export function Choices({ card: c }: { card: Of<'choices'> }) {
  const say = useContext(Say);
  return (
    <ul className="space-y-2">
      {c.items.map((i, n) => (
        <li key={n}>
          <button type="button" disabled={!say} onClick={() => say?.(i.text)} className="press well flex min-h-[52px] w-full items-center gap-3 px-4 py-2.5 text-left enabled:hover:bg-foreground/[0.08] disabled:opacity-60">
            <span className="min-w-0 flex-1"><span className="block text-[15px] font-medium leading-[21px]">{i.text}</span>{i.note && <span className="block text-[13px] leading-[18px] text-muted-foreground">{i.note}</span>}</span>
            <ChevronRight className="size-4 shrink-0 text-foreground/40" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Up is more gain, right is more effort. Ideas on the same spot stand side by side. */
export function Matrix({ card: c }: { card: Of<'matrix'> }) {
  const spots = new Map<string, number>();
  const order = [...c.items].map((i, n) => ({ ...i, n })).sort((a, b) => (b.gain - b.effort) - (a.gain - a.effort));
  return (
    <div className="flex flex-col gap-5 @md:flex-row @md:items-center">
      <figure className="mx-auto w-full max-w-[250px] shrink-0">
        <div className="well relative aspect-square" aria-hidden>
          <span className="absolute inset-x-0 top-1/2 h-px bg-foreground/10" /><span className="absolute inset-y-0 left-1/2 w-px bg-foreground/10" />
          <span className="absolute left-3 top-2.5 text-[12px] text-tint">Faça primeiro</span><span className="absolute bottom-2.5 right-3 text-[12px] text-foreground/45">Deixe para depois</span>
          {order.map((i, place) => {
            const key = `${i.gain},${i.effort}`;
            const beside = spots.get(key) ?? 0;
            spots.set(key, beside + 1);
            return <span key={i.n} className="pop absolute grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-primary text-[13px] font-semibold text-primary-foreground" style={{ left: `calc(${12 + ((i.effort - 1) / 4) * 76}% + ${beside * 18}px)`, top: `${88 - ((i.gain - 1) / 4) * 70}%`, '--i': place } as React.CSSProperties}>{place + 1}</span>;
          })}
        </div>
        <figcaption className="mt-1.5 flex justify-between text-[12px] text-foreground/50"><span>↑ impacto</span><span>esforço →</span></figcaption>
      </figure>
      <ol className="min-w-0 flex-1 space-y-2.5">{order.map((i, place) => <li key={i.n} className="flex gap-3 text-[15px] leading-[21px]"><b className="w-4 shrink-0 text-right font-semibold tabular-nums text-tint">{place + 1}</b><span className="min-w-0">{i.name}</span></li>)}</ol>
    </div>
  );
}
