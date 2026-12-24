'use client';

/** The richer cards of Lumi: covers, faces, shares, a week, a map of hours, and texts to copy. */
import Link from 'next/link';
import { useState } from 'react';
import { Check, Copy, Minus, Plus, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { Poster } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { UNIT, type Card, type ListItem } from '@/lib/agent/cards';
import { copyText } from '@/lib/client/clipboard';
import { localFileUrl } from '@/lib/client/media';
import { cn } from '@/lib/utils';
import { Lumi } from './lumi';

type Of<T extends Card['type']> = Extract<Card, { type: T }>;

export const pictureUrl = (image?: string) => (image ? (/^https?:/.test(image) ? image : localFileUrl(image)) : null);

export const NETWORK: Record<string, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' };

/** A link inside the app, outside it, or nothing. */
export function Go({ href, className, children }: { href?: string; className?: string; children: React.ReactNode }) {
  if (!href) return <div className={className}>{children}</div>;
  if (href.startsWith('/')) return <Link href={href} className={className}>{children}</Link>;
  return <a href={href} target="_blank" rel="noreferrer" className={className}>{children}</a>;
}

export function Gallery({ card: c }: { card: Of<'gallery'> }) {
  return (
    <ul className="-mx-4 flex snap-x scroll-pl-4 gap-3 overflow-x-auto px-4 pb-1 sm:-mx-5 sm:scroll-pl-5 sm:px-5">
      {c.items.map((i: ListItem, n) => (
        <li key={n} className="w-[132px] shrink-0 snap-start">
          <Go href={i.href} className="press block">
            <Poster src={pictureUrl(i.image)} className="aspect-[9/14] w-full rounded-xl">
              {i.value && <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent px-2.5 pb-2 pt-8 text-[17px] font-semibold tabular-nums">{i.value}</span>}
              <span className="absolute left-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[12px] font-medium tabular-nums">{n + 1}</span>
            </Poster>
            <span className="mt-2 line-clamp-2 text-[13px] font-medium leading-[18px]">{i.title}</span>
            {i.detail && <span className="mt-0.5 block text-[12px] leading-4 text-foreground/55">{i.detail}</span>}
          </Go>
        </li>
      ))}
    </ul>
  );
}

function Face({ image, name }: { image?: string; name: string }) {
  const [bad, setBad] = useState(false);
  return (
    <span className="relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-full bg-foreground/[0.09] text-[15px] font-medium text-foreground/50" aria-hidden>
      {name.replace(/^@/, '').charAt(0).toUpperCase()}
      {/* eslint-disable-next-line @next/next/no-img-element -- the picture's own address */}
      {image && !bad && <img src={pictureUrl(image)!} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} className="absolute inset-0 size-full object-cover" />}
    </span>
  );
}

export function People({ card: c }: { card: Of<'people'> }) {
  return (
    <ol className="-mx-2 space-y-0.5">
      {c.items.map((p, n) => (
        <li key={n} className={cn('flex min-h-[54px] items-center gap-3 rounded-xl px-2', p.mine && 'bg-primary/15')}>
          <span className={cn('w-7 shrink-0 text-center text-[15px] tabular-nums', (p.place ?? 9) <= 3 ? 'font-semibold text-tint' : 'text-foreground/50')}>{p.place ?? n + 1}</span>
          <Face image={p.image} name={p.name} />
          <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-medium leading-5">{p.name}</span>{p.note && <span className="block text-[13px] leading-[18px] text-muted-foreground">{p.note}</span>}</span>
          <span className="shrink-0 text-[15px] font-semibold tabular-nums">{p.value}</span>
        </li>
      ))}
    </ol>
  );
}

/** Lightness, not hue, tells the parts apart, and each is also named beside the ring. */
const shade = (i: number) => `oklch(${Math.max(0.42, 0.86 - i * 0.11)} ${Math.max(0.05, 0.13 - i * 0.012)} var(--hue))`;

export function Share({ card: c }: { card: Of<'share'> }) {
  const items = [...c.items].sort((a, b) => b.value - a.value);
  const total = items.reduce((s, i) => s + i.value, 0) || 1;
  const round = 2 * Math.PI * 42;
  let from = 0;
  return (
    <div className="flex flex-col items-center gap-5 @sm:flex-row">
      <svg viewBox="0 0 100 100" className="spin-in size-36 shrink-0 -rotate-90" aria-hidden>
        {items.map((i, n) => {
          const part = (i.value / total) * round;
          const at = from;
          from += part;
          return <circle key={n} cx="50" cy="50" r="42" fill="none" stroke={shade(n)} strokeWidth="13" strokeDasharray={`${Math.max(0, part - (items.length > 1 ? 1.6 : 0))} ${round}`} strokeDashoffset={-at} />;
        })}
      </svg>
      <ul className="w-full min-w-0 flex-1 space-y-2.5">
        {items.map((i, n) => (
          <li key={n} className="flex items-center gap-2.5 text-[15px]">
            <span className="size-3 shrink-0 rounded-full" style={{ background: shade(n) }} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{i.name}</span>
            <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{UNIT[c.unit](i.value)}</span>
            <span className="w-11 shrink-0 text-right font-semibold tabular-nums">{Math.round((i.value / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Versus({ card: c }: { card: Of<'versus'> }) {
  return (
    <table className="w-full table-fixed text-left">
      <thead><tr><td className="w-[34%]" />{c.sides.map((s, i) => <th key={i} scope="col" className="pb-2.5 pl-3 text-[13px] font-medium leading-[18px] text-muted-foreground [overflow-wrap:anywhere]">{s}</th>)}</tr></thead>
      <tbody>
        {c.items.map((r, i) => (
          <tr key={i} className="border-t border-foreground/[0.07] align-top">
            <th scope="row" className="py-3 text-[13px] font-normal leading-5 text-muted-foreground">{r.label}</th>
            {(['a', 'b'] as const).map((s) => <td key={s} className={cn('py-3 pl-3 text-[15px] font-medium leading-5 tabular-nums [overflow-wrap:anywhere]', r.better === s && 'text-tint')}>{r[s]}{r.better === s && <Check className="ml-1.5 inline size-4 align-[-2px]" strokeWidth={2.6} aria-label="melhor" />}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Heat({ card: c }: { card: Of<'heat'> }) {
  const times = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  return (
    <div>
      <div>
        <table className="w-full table-fixed border-separate border-spacing-[3px] text-center text-[12px] tabular-nums @md:border-spacing-1">
          <thead><tr><td className="w-9 @md:w-14" />{c.columns.map((h) => <th key={h} scope="col" aria-label={h} className="pb-1 font-normal text-foreground/50">{h.split(' às ')[0]}<span className="hidden @md:inline">–{h.split(' às ')[1]}</span></th>)}</tr></thead>
          <tbody>
            {c.items.map((r, day) => (
              <tr key={r.name}>
                <th scope="row" className="pr-1 text-left text-[13px] font-medium text-muted-foreground">{r.name.slice(0, 3)}</th>
                {r.values.map((v, i) => (
                  <td key={i} title={v === null ? 'Nenhum vídeo' : `${r.name}, ${c.columns[i]}: ${times(v)}x o normal`} className={cn('pop h-9 rounded-lg font-medium', v === null ? 'bg-foreground/[0.04] text-foreground/25' : v >= 1.4 && 'text-primary-foreground')} style={{ '--i': (day + i) / 2, ...(v === null ? {} : { background: `oklch(0.74 0.15 var(--hue) / ${Math.min(1, 0.1 + 0.55 * v).toFixed(2)})` }) } as React.CSSProperties}>
                    {v === null ? '·' : times(v)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {c.note && <p className="mt-3 text-[13px] leading-[18px] text-foreground/50">{c.note}</p>}
    </div>
  );
}

export function Week({ card: c }: { card: Of<'calendar'> }) {
  const day = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString('pt-BR', { ...o, timeZone: 'UTC' }).replace('.', '');
  return (
    <ul className="space-y-4">
      {c.items.map((d) => (
        <li key={d.date} className="flex gap-3.5">
          <span className="grid h-[52px] w-12 shrink-0 content-center rounded-xl bg-primary/15 text-center"><span className="text-[12px] leading-4 text-tint">{day(d.date, { weekday: 'short' })}</span><span className="text-[19px] font-semibold leading-6 tabular-nums">{day(d.date, { day: 'numeric' })}</span></span>
          <ul className="min-w-0 flex-1 space-y-2 pt-0.5">
            {d.posts.map((p, i) => (
              <li key={i} className="flex gap-3 text-[15px] leading-5">
                <span className="w-11 shrink-0 tabular-nums text-muted-foreground">{p.time}</span>
                <span className="min-w-0"><span className="line-clamp-2 font-medium">{p.title}</span>{p.platform && <span className="block text-[13px] leading-[18px] text-foreground/50">{p.platform.split(',').map((x) => NETWORK[x] ?? x).join(', ')}</span>}</span>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

export function Texts({ card: c }: { card: Of<'texts'> }) {
  const [done, setDone] = useState<number | null>(null);
  const copy = (n: number) => void copyText(c.items[n]!.text).then(() => { setDone(n); setTimeout(() => setDone(null), 1600); }, () => toast.error('Não consegui copiar.'));
  return (
    <ul className="space-y-2">
      {c.items.map((t, n) => (
        <li key={n} className="well flex items-start gap-1 py-1.5 pl-4 pr-1.5">
          <div className="min-w-0 flex-1 py-1.5"><p className="whitespace-pre-line text-[15px] font-medium leading-[21px] [overflow-wrap:anywhere]">{t.text}</p>{t.note && <p className="mt-1 text-[13px] leading-[18px] text-muted-foreground">{t.note}</p>}</div>
          <button type="button" onClick={() => copy(n)} aria-label={done === n ? 'Copiado' : `Copiar: ${t.text.slice(0, 60)}`} className="press grid size-10 shrink-0 place-items-center rounded-full text-foreground/55 hover:bg-foreground/10 hover:text-foreground">{done === n ? <Check className="size-[18px] text-success" /> : <Copy className="size-[18px]" />}</button>
        </li>
      ))}
    </ul>
  );
}

export function VerdictCard({ card: c }: { card: Of<'verdict'> }) {
  const side = (title: string, lines: string[], Icon: typeof Plus, tone: string) => lines.length > 0 && (
    <div className="min-w-0 flex-1">
      <h4 className="mb-2 text-[15px] font-semibold">{title}</h4>
      <ul className="space-y-2">{lines.map((l, i) => <li key={i} className="flex gap-2.5 text-[15px] leading-[21px] text-foreground/85"><Icon className={cn('mt-[3px] size-4 shrink-0', tone)} strokeWidth={2.6} aria-hidden />{l}</li>)}</ul>
    </div>
  );
  return <><div className="flex flex-col gap-5 @md:flex-row">{side('A favor', c.good, Plus, 'text-success')}{side('Contra', c.bad, Minus, 'text-destructive')}</div>{c.say && <p className="mt-4 text-[15px] font-medium">{c.say}</p>}</>;
}

export function Lesson({ card: c, onDrop }: { card: Of<'lesson'>; onDrop: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const kept = c.status === 'kept';
  return (
    <div className="flex items-center gap-4">
      <Lumi size={64} mood={kept ? 'learning' : 'idle'} />
      <div className="min-w-0 flex-1">
        <p className={cn('text-[15px] font-medium leading-[21px] [overflow-wrap:anywhere]', !kept && 'text-foreground/45 line-through')}>{c.text}</p>
        {kept ? <Button variant="ghost" size="sm" className="-ml-3 mt-1" disabled={busy} onClick={() => { setBusy(true); void onDrop().finally(() => setBusy(false)); }}><Undo2 /> Esquecer</Button> : <p className="mt-1 text-[13px] text-foreground/50">Esquecido</p>}
      </div>
    </div>
  );
}
