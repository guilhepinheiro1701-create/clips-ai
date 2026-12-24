'use client';

/** The cards Lumi puts in a conversation (lib/agent/cards.ts), in the app's own glass. */
import Link from 'next/link';
import { ArrowUpRight, Check, ChevronRight, ExternalLink, Send, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Poster, Status } from '@/components/glass';
import { Columns, Meter, Trend, dayName } from '@/components/glass/charts';
import { Button } from '@/components/ui/button';
import { UNIT, type Card } from '@/lib/agent/cards';
import { compact } from '@/lib/words';
import { cn } from '@/lib/utils';
import { Change, Choices, Funnel, Gauge, Lines, Matrix, PostCard, Script, StepsCard, Timeline } from './drawings';
import { Gallery, Go, Heat, Lesson, People, Share, Texts, Versus, VerdictCard, Week, pictureUrl } from './pictures';

export type Tap = (action: 'yes' | 'no' | 'check', item?: number) => Promise<void>;

/** Rises when it is first seen, and then what is inside draws itself (`.canvas` in globals.css). */
export function CardView({ card, onTap }: { card: Card; onTap: Tap }) {
  const box = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const watch = new IntersectionObserver(([e]) => { if (e!.isIntersecting) { setSeen(true); watch.disconnect(); } }, { rootMargin: '0px 0px -24px' });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  return (
    <section ref={box} data-in={seen || undefined} className="canvas glass min-w-0 p-4 sm:p-5">
      {card.title && <h3 className="mb-3 text-[13px] font-medium leading-[18px] text-muted-foreground">{card.title}</h3>}
      <Body card={card} onTap={onTap} />
    </section>
  );
}

function Body({ card: c, onTap }: { card: Card; onTap: Tap }) {
  switch (c.type) {
    case 'figures':
      return (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-4 @md:grid-cols-4">
          {c.items.map((i, n) => (
            <div key={n} className="flex min-w-0 flex-col">
              <dt className="order-2 text-[13px] leading-[18px] text-muted-foreground [overflow-wrap:anywhere]">{i.label}</dt>
              <dd className="text-[24px] font-semibold leading-8 tracking-[-0.02em] tabular-nums"><Count value={i.value} /></dd>
              {i.note && <dd className="order-3 text-[12px] leading-4 text-foreground/50">{i.note}</dd>}
            </div>
          ))}
        </dl>
      );
    case 'line':
      return <Line card={c} />;
    case 'bars': {
      const top = Math.max(1e-9, ...c.items.map((i) => i.value));
      return (
        <ul className="space-y-3">
          {c.items.map((i, n) => (
            <li key={n}>
              <div className="mb-1.5 flex items-baseline gap-3 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">{i.name}</span>
                {i.note && <span className="shrink-0 text-[12px] text-foreground/50">{i.note}</span>}
                <span className="shrink-0 font-semibold tabular-nums">{UNIT[c.unit](i.value)}</span>
              </div>
              <Meter value={i.value / top} />
            </li>
          ))}
        </ul>
      );
    }
    case 'table':
      return (
        <div className="-mx-4 overflow-x-auto px-4 sm:-mx-5 sm:px-5">
          <table className="w-full text-left text-sm">
            <thead><tr>{c.columns.map((h, i) => <th key={i} scope="col" className="pb-2 pr-4 text-[12px] font-medium text-foreground/50 last:pr-0">{h}</th>)}</tr></thead>
            <tbody>{c.rows.map((r, i) => <tr key={i} className="border-t border-foreground/[0.07]">{r.map((x, j) => <td key={j} className={cn('py-2.5 pr-4 align-top tabular-nums last:pr-0', j === 0 ? 'font-medium' : 'text-muted-foreground')}>{x}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
    case 'list':
      return (
        <ul className="-my-1.5">
          {c.items.map((i, n) => {
            const row = (
              <>
                {i.image && <Poster src={pictureUrl(i.image)} className="h-[52px] w-[42px] rounded-lg" />}
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-[15px] font-medium leading-5">{i.title}</span>
                  {i.detail && <span className="mt-0.5 block text-[13px] leading-[18px] text-muted-foreground">{i.detail}</span>}
                </span>
                {i.value && <span className="shrink-0 text-[15px] font-semibold tabular-nums">{i.value}</span>}
                {i.href && (i.href.startsWith('/') ? <ChevronRight className="size-4 shrink-0 text-foreground/40" /> : <ArrowUpRight className="size-4 shrink-0 text-foreground/40" />)}
              </>
            );
            const look = 'flex items-center gap-3 rounded-lg py-2.5';
            return (
              <li key={n}>
                <Go href={i.href} className={cn(look, i.href && 'press -mx-2 px-2 hover:bg-foreground/[0.06]')}>{row}</Go>
              </li>
            );
          })}
        </ul>
      );
    case 'columns': return <Columns data={c.items} format={c.unit === 'whole' ? compact : UNIT[c.unit]} label={c.title} />;
    case 'lines': return <Lines card={c} />;
    case 'funnel': return <Funnel card={c} />;
    case 'gauge': return <Gauge card={c} />;
    case 'change': return <Change card={c} />;
    case 'timeline': return <Timeline card={c} />;
    case 'steps': return <StepsCard card={c} />;
    case 'script': return <Script card={c} />;
    case 'post': return <PostCard card={c} />;
    case 'choices': return <Choices card={c} />;
    case 'matrix': return <Matrix card={c} />;
    case 'gallery': return <Gallery card={c} />;
    case 'people': return <People card={c} />;
    case 'share': return <Share card={c} />;
    case 'versus': return <Versus card={c} />;
    case 'heat': return <Heat card={c} />;
    case 'calendar': return <Week card={c} />;
    case 'texts': return <Texts card={c} />;
    case 'verdict': return <VerdictCard card={c} />;
    case 'lesson': return <Lesson card={c} onDrop={() => onTap('no')} />;
    case 'progress':
      return (
        <ul className="space-y-4">
          {c.items.map((i, n) => (
            <li key={n}>
              <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm"><span className="font-medium">{i.label}</span><span className="font-semibold tabular-nums">{Math.round(i.value * 100)}%</span></div>
              <Meter value={i.value} />
              {i.note && <p className="mt-1.5 text-[13px] leading-[18px] text-muted-foreground">{i.note}</p>}
            </li>
          ))}
        </ul>
      );
    case 'plan':
      return (
        <ul className="-my-1">
          {c.items.map((i, n) => (
            <li key={n}>
              <button type="button" role="checkbox" aria-checked={i.done} onClick={() => void onTap('check', n)} className="press flex min-h-11 w-full items-start gap-3 rounded-lg py-2.5 text-left">
                <span className={cn('mt-px grid size-[22px] shrink-0 place-items-center rounded-full', i.done ? 'bg-primary text-primary-foreground' : 'shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.3)]')}>{i.done && <Check className="size-3.5" strokeWidth={3} />}</span>
                <span className="min-w-0 flex-1"><span className={cn('block text-[15px] leading-6', i.done && 'text-foreground/45 line-through')}>{i.text}</span>{i.when && <span className="block text-[13px] text-muted-foreground">{i.when}</span>}</span>
              </button>
            </li>
          ))}
        </ul>
      );
    case 'confirm':
      return (
        <>
          <dl className="space-y-2.5">
            {c.lines.map((l, n) => <div key={n} className="flex flex-col gap-0.5 @md:flex-row @md:gap-4"><dt className="shrink-0 text-[13px] leading-6 text-muted-foreground @md:w-32">{l.label}</dt><dd className="min-w-0 whitespace-pre-line text-[15px] font-medium leading-6 [overflow-wrap:anywhere]">{l.value}</dd></div>)}
          </dl>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {c.status === 'waiting' ? <Choose yes="Confirmar" onTap={onTap} icon={Check} />
              : <Status tone={({ running: 'working', done: 'good', failed: 'bad', cancelled: 'quiet' } as const)[c.status]}>{c.status === 'running' ? 'Fazendo…' : c.status === 'cancelled' ? 'Cancelado' : c.result}</Status>}
            {c.status === 'done' && c.href && <Button asChild variant="ghost" size="sm"><Link href={c.href}>Abrir</Link></Button>}
          </div>
        </>
      );
    case 'claude':
      return (
        <>
          <p className="whitespace-pre-line text-[15px] leading-6 text-foreground/85 [overflow-wrap:anywhere]">{c.body}</p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {c.status === 'draft' ? <Choose yes="Enviar ao Claude" onTap={onTap} icon={Send} />
              : <Status tone={({ waiting: 'accent', working: 'working', done: 'good', cancelled: 'quiet' } as const)[c.status]}>{{ waiting: 'Enviado, esperando o Claude', working: 'O Claude está fazendo', done: 'O Claude terminou', cancelled: 'Cancelado' }[c.status]}</Status>}
            {c.url && <Button asChild variant="ghost" size="sm"><a href={c.url} target="_blank" rel="noreferrer"><ExternalLink /> Abrir no Claude</a></Button>}
            {c.status === 'waiting' && <Button variant="ghost" size="sm" onClick={() => void onTap('no')}>Cancelar</Button>}
          </div>
        </>
      );
  }
}

/** A number that runs up to itself, whatever is written around it. */
function Count({ value }: { value: string }) {
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = el.current;
    const m = /\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?/.exec(value);
    const card = el.current?.closest('.canvas');
    // Dates, times and "3 de 5" are not amounts.
    if (!m || !card || /\d[/:]\d| de /.test(value) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const to = Number(m[0].replace(/\./g, '').replace(',', '.'));
    const digits = m[0].split(',')[1]?.length ?? 0;
    let frame = 0;
    let start = 0;
    const run = (now: number) => {
      if (!el.current) return;
      if (!card.hasAttribute('data-in')) { frame = requestAnimationFrame(run); return; }
      start ||= now;
      const k = Math.min(1, (now - start) / 800);
      el.current.textContent = k === 1 ? value : value.replace(m[0], (to * (1 - (1 - k) ** 3)).toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
      if (k < 1) frame = requestAnimationFrame(run);
    };
    frame = requestAnimationFrame(run);
    return () => { cancelAnimationFrame(frame); if (node) node.textContent = value; };
  }, [value]);
  return <span ref={el}>{value}</span>;
}

function Choose({ yes, icon: Icon, onTap }: { yes: string; icon: typeof Check; onTap: Tap }) {
  const [busy, setBusy] = useState(false);
  const tap = (a: 'yes' | 'no') => { setBusy(true); void onTap(a).finally(() => setBusy(false)); };
  return (
    <>
      <Button size="sm" disabled={busy} onClick={() => tap('yes')}><Icon /> {yes}</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => tap('no')}><X /> Não</Button>
    </>
  );
}

function Line({ card: c }: { card: Extract<Card, { type: 'line' }> }) {
  // The shared chart reads dates; a retention curve counts seconds, and gets a plain one.
  if (c.points.every((p) => /^\d{4}-\d{2}-\d{2}/.test(p.date))) {
    return <Trend points={c.points.map((p) => ({ date: p.date, seen: p.value }))} format={c.unit === 'whole' ? compact : UNIT[c.unit]} label={c.title} height={180} />;
  }
  const top = Math.max(1, ...c.points.map((p) => p.value));
  const at = (i: number) => `${((i / Math.max(1, c.points.length - 1)) * 300).toFixed(1)},${(96 - (c.points[i]!.value / top) * 90).toFixed(1)}`;
  const line = c.points.map((_, i) => at(i)).join(' ');
  return (
    <figure role="img" aria-label={`${c.title}: ${c.points.map((p) => `${p.date}, ${UNIT[c.unit](p.value)}`).slice(0, 20).join('; ')}`}>
      <svg viewBox="0 0 300 100" preserveAspectRatio="none" className="wipe h-36 w-full" aria-hidden>
        <polygon points={`0,96 ${line} 300,96`} className="fill-primary/15" />
        <polyline points={line} fill="none" stroke="oklch(0.84 0.10 var(--hue))" strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
      <figcaption className="mt-1.5 flex justify-between text-[12px] tabular-nums text-foreground/50"><span>{label(c.points[0]!.date)} · {UNIT[c.unit](c.points[0]!.value)}</span><span>{label(c.points.at(-1)!.date)} · {UNIT[c.unit](c.points.at(-1)!.value)}</span></figcaption>
    </figure>
  );
}
const label = (d: string) => (/^\d{4}-/.test(d) ? dayName(d) : d);
