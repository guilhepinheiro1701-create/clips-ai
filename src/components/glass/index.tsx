'use client';

/** The small parts every screen is made of. */
import Link from 'next/link';
import { ChevronRight, Film, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useId, useState } from 'react';
import { cn } from '@/lib/utils';
import { Gem } from './pip';

export { Gem, Pip } from './pip';

type Icon = React.ComponentType<{ className?: string; style?: React.CSSProperties }>;

/** What a status is painted with. A word always goes with it. */
export type Tone = 'accent' | 'good' | 'warn' | 'bad' | 'working' | 'quiet';
const DOT: Record<Tone, string> = {
  accent: 'bg-primary',
  good: 'bg-success',
  warn: 'bg-warning',
  bad: 'bg-destructive',
  working: 'bg-working',
  quiet: 'bg-foreground/50',
};

/** A coloured dot and a word: never colour alone. */
export function Status({ tone = 'quiet', children, className }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-[7px] text-[13px] font-medium leading-[18px] text-muted-foreground', className)}>
      <span className={cn('size-2 shrink-0 rounded-full', DOT[tone])} aria-hidden />
      <span className="min-w-0">{children}</span>
    </span>
  );
}

/** A status that stands alone under a title; with onClick or href, a way to what it is about. */
export function Tag({ tone, children, onClick, href, className }: { tone?: Tone; children: React.ReactNode; onClick?: () => void; href?: string; className?: string }) {
  const look = cn('inline-flex items-center rounded-full bg-foreground/[0.06] px-[15px] py-2', (onClick || href) && 'press hover:bg-foreground/10', className);
  const word = <Status tone={tone}>{children}</Status>;
  if (href) return <Link href={href} className={look}>{word}</Link>;
  return onClick ? <button type="button" onClick={onClick} className={look}>{word}</button> : <span className={look}>{word}</span>;
}

/** A named group: the label stands outside, on the room; the pane holds the content. */
export function Panel({
  title,
  trailing,
  children,
  className,
  bare = false,
  id,
}: {
  title?: React.ReactNode;
  trailing?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  /** Without a pane of its own, for content made of panes. */
  bare?: boolean;
  id?: string;
}) {
  return (
    <section id={id} className="min-w-0 scroll-mt-6">
      {(title || trailing) && (
        <div className="mb-2.5 flex min-h-8 items-end justify-between gap-3">
          <h2 className="section-title min-w-0 pb-1">{title}</h2>
          {trailing && <div className="flex shrink-0 items-center gap-2 pr-1">{trailing}</div>}
        </div>
      )}
      <div className={cn(!bare && 'glass p-5', className)}>{children}</div>
    </section>
  );
}

/** One choice out of a few, side by side. The highlight slides to the one chosen. */
export function Segments<T extends string>({
  options,
  value,
  onChange,
  className,
  label,
  small = false,
}: {
  options: ReadonlyArray<{ value: T; label: React.ReactNode; icon?: Icon; count?: number }>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
  label?: string;
  small?: boolean;
}) {
  const id = useId();
  return (
    <div role="tablist" aria-label={label} className={cn('no-scrollbar flex w-full gap-0.5 overflow-x-auto rounded-full bg-foreground/[0.06] p-1 sm:w-fit', className)}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(o.value)}
            className={cn(
              'relative flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full font-medium transition-colors sm:flex-none',
              small ? 'min-h-9 px-3 text-[13px]' : 'min-h-11 px-[18px] text-sm',
              on ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {on && <motion.span layoutId={id} className="absolute inset-0 rounded-full bg-foreground/[0.14]" transition={{ type: 'spring', bounce: 0.12, duration: 0.42 }} aria-hidden />}
            {o.icon && <o.icon className="relative size-4" />}
            <span className="relative">{o.label}</span>
            {o.count != null && o.count > 0 && <span className="relative text-[12px] tabular-nums opacity-60">{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function Chip({ on, className, children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { on?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      className={cn(
        'press inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-medium disabled:opacity-50 [&_svg]:size-4',
        on ? 'bg-primary/15 text-tint shadow-[inset_0_0_0_1.5px_oklch(0.74_0.15_var(--hue))]' : 'bg-foreground/[0.06] text-foreground hover:bg-foreground/10',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export function Ring({ value, size = 60, width = 5, children, className }: { value: number; size?: number; width?: number; children?: React.ReactNode; className?: string }) {
  const r = (size - width) / 2;
  const round = 2 * Math.PI * r;
  const shown = Math.max(0, Math.min(1, value));
  return (
    <span
      role="progressbar"
      aria-valuenow={Math.round(shown * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn('relative grid shrink-0 place-items-center', className)}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgb(255 255 255 / .1)" strokeWidth={width} />
        {shown > 0 && (
          <circle
            cx={size / 2} cy={size / 2} r={r} fill="none" stroke="oklch(0.74 0.15 var(--hue))" strokeWidth={width} strokeLinecap="round"
            strokeDasharray={round} strokeDashoffset={round * (1 - shown)} className="transition-[stroke-dashoffset] duration-700 ease-glide"
          />
        )}
      </svg>
      <span className="relative text-[13px] font-medium tabular-nums">{children}</span>
    </span>
  );
}

/** A cell of a bento: glossy icon, name, detail. */
export function Cell({ icon, name, detail, hue, href, onClick, badge }: { icon: Icon; name: string; detail?: React.ReactNode; hue?: number; href?: string; onClick?: () => void; badge?: boolean }) {
  const inner = (
    <>
      <Gem icon={icon} hue={hue} />
      <span className="mt-3 block text-[15px] font-medium leading-5">{name}</span>
      {detail != null && <span className="mt-0.5 line-clamp-2 text-[13px] leading-[18px] text-foreground/55">{detail}</span>}
      {badge && <span className="absolute right-4 top-4 size-2 rounded-full bg-primary" aria-hidden />}
    </>
  );
  const look = 'glass-link relative flex h-full flex-col items-center px-3 py-5 text-center';
  return href ? <Link href={href} className={look}>{inner}</Link> : <button type="button" onClick={onClick} className={cn(look, 'w-full')}>{inner}</button>;
}

/** A row like a chat in a list: picture, title, line under it, something small on the right. */
export function Row({
  lead, title, detail, trail, href, onClick, active, className,
}: {
  lead?: React.ReactNode; title: React.ReactNode; detail?: React.ReactNode; trail?: React.ReactNode; href?: string; onClick?: () => void; active?: boolean; className?: string;
}) {
  const inner = (
    <>
      {lead}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium leading-[21px]">{title}</span>
        {detail != null && <span className="block truncate text-[13px] leading-[18px] text-muted-foreground">{detail}</span>}
      </span>
      {trail ?? ((href || onClick) && <ChevronRight className="size-[18px] shrink-0 text-foreground/40" aria-hidden />)}
    </>
  );
  const look = cn(
    'flex w-full items-center gap-3.5 rounded-xl px-3 py-2.5 text-left',
    (href || onClick) && 'press hover:bg-foreground/[0.06]',
    active && 'bg-primary/15 hover:bg-primary/20',
    className,
  );
  if (href) return <Link href={href} className={look} aria-current={active ? 'page' : undefined}>{inner}</Link>;
  return onClick ? <button type="button" onClick={onClick} className={look}>{inner}</button> : <div className={look}>{inner}</div>;
}

/** A clip's picture, upright, with the film mark until there is one. */
export function Poster({ src, alt = '', className, children }: { src: string | null | undefined; alt?: string; className?: string; children?: React.ReactNode }) {
  const [bad, setBad] = useState<string | null>(null);
  return (
    <span className={cn('relative grid shrink-0 place-items-center overflow-hidden rounded-xl bg-foreground/[0.06]', className)}>
      <Film className="size-[22px] max-w-[60%] text-foreground/40" aria-hidden />
      {/* eslint-disable-next-line @next/next/no-img-element -- files come from the server's own storage route */}
      {src && bad !== src && <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setBad(src)} className="absolute inset-0 size-full object-cover" />}
      {children}
    </span>
  );
}

/** A number that matters, with its name under it. */
export function Figure({ value, label, hint, className }: { value: React.ReactNode; label: React.ReactNode; hint?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0 [container-type:inline-size]', className)}>
      {/* Shrinks with its column, so R$ 1.021 is never cut to R$ 1.... */}
      <p className="truncate text-[clamp(13px,19cqw,26px)] font-semibold leading-8 tracking-[-0.028em] tabular-nums">{value}</p>
      <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">{label}</p>
      {hint && <p className="mt-0.5 text-[13px] leading-[18px] text-foreground/50">{hint}</p>}
    </div>
  );
}

/** A label over its control, set in like the field it names. */
export function Labelled({ label, hint, htmlFor, children, className }: { label: React.ReactNode; hint?: React.ReactNode; htmlFor?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0 space-y-[7px]', className)}>
      <label htmlFor={htmlFor} className="block px-4 text-[13px] font-medium text-muted-foreground">{label}</label>
      {children}
      {hint && <p className="px-4 text-[13px] leading-[18px] text-foreground/50">{hint}</p>}
    </div>
  );
}

/** A setting: what it does on the left, its control on the right. */
export function Setting({ title, detail, children, className }: { title: React.ReactNode; detail?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex min-h-12 items-center justify-between gap-4 py-2', className)}>
      <div className="min-w-0">
        <p className="text-[15px] font-medium leading-[21px]">{title}</p>
        {detail && <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">{detail}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function RoundClose({ onClick, label = 'Fechar' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} className="press grid size-9 shrink-0 place-items-center rounded-full bg-foreground/10 text-muted-foreground hover:bg-foreground/15 hover:text-foreground">
      <X className="size-4" />
    </button>
  );
}
