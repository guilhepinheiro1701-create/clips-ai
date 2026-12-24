'use client';

/**
 * The charts every screen shares, drawn as plain SVG in the screen's own hue:
 * a line with its forecast, columns, and bars that share a total.
 *
 * One hue per chart, so none needs a legend: the title names the measure and
 * the pointer (or a finger) reads out any day.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

const LINE = 'oklch(0.84 0.10 var(--hue))';
const BODY = 'oklch(0.74 0.15 var(--hue))';

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const watch = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  return [ref, width] as const;
}

/** "2026-12-23" as "23 de dez.", whatever the reader's timezone. */
export const dayName = (date: string) => new Date(`${date.slice(0, 10)}T12:00:00Z`).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** The next round number above, so the scale reads well. */
function roundUp(n: number) {
  const unit = 10 ** Math.floor(Math.log10(Math.max(1, n)));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((m) => m * unit).find((v) => v >= n) ?? n;
}

export interface TrendPoint {
  date: string;
  /** What happened; null in the future. */
  seen?: number | null;
  /** The forecast and its range; null in the past. */
  base?: number | null;
  low?: number | null;
  high?: number | null;
}

/** What happened as a solid line; the forecast dashed, inside its shaded range. */
export function Trend({ points, format, label, height = 220, marks = [], range = ['Pior', 'Melhor'] }: {
  points: TrendPoint[];
  format: (n: number) => string;
  /** What is measured, read aloud and shown while pointing. */
  label: string;
  height?: number;
  marks?: Array<{ date: string; label: string }>;
  range?: [string, string];
}) {
  const [box, width] = useWidth<HTMLDivElement>();
  const [at, setAt] = useState<number | null>(null);
  const fill = useId();
  if (points.length < 2) return <p className="py-10 text-center text-[15px] text-muted-foreground">Dados insuficientes ainda.</p>;

  const top = roundUp(Math.max(1, ...points.flatMap((p) => [p.seen ?? 0, p.high ?? 0, p.base ?? 0])));
  const head = marks.length ? 26 : 8;
  const floor = height - 24;
  const x = (i: number) => (width * i) / (points.length - 1);
  const y = (v: number) => floor - (Math.max(0, v) / top) * (floor - head);
  const path = (key: 'seen' | 'base' | 'high' | 'low', back = false) => {
    const list = points.map((p, i) => ({ i, v: p[key] })).filter((p): p is { i: number; v: number } => p.v != null);
    if (back) list.reverse();
    return list.map((p, n) => `${n || back ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  };
  const seen = points.flatMap((p, i) => (p.seen != null ? [i] : []));
  const last = seen[seen.length - 1];
  const hasFuture = points.some((p) => p.base != null);
  const band = points.some((p) => p.low != null && p.high != null);
  const now = at != null ? points[at] : null;
  const ends = last != null && last > points.length * 0.12 && last < points.length * 0.88 ? [0, last, points.length - 1] : [0, points.length - 1];

  return (
    <div
      ref={box}
      role="img"
      aria-label={`${label}, de ${dayName(points[0]!.date)} a ${dayName(points[points.length - 1]!.date)}. ${last != null ? `Último valor: ${format(points[last]!.seen!)}.` : ''}`}
      className="relative w-full touch-pan-y select-none"
      style={{ height }}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setAt(Math.max(0, Math.min(points.length - 1, Math.round(((e.clientX - r.left) / r.width) * (points.length - 1)))));
      }}
      onPointerLeave={() => setAt(null)}
    >
      {width > 0 && (
        <svg width={width} height={height} className="wipe absolute inset-0 overflow-visible" aria-hidden>
          <defs>
            <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={BODY} stopOpacity=".3" />
              <stop offset="1" stopColor={BODY} stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0, 0.5, 1].map((k) => <line key={k} x1={0} x2={width} y1={y(top * k)} y2={y(top * k)} stroke="rgb(255 255 255 / .07)" />)}
          {[0.5, 1].map((k) => <text key={k} x={0} y={y(top * k) - 5} className="fill-foreground/45 text-[12px] tabular-nums">{format(top * k)}</text>)}
          {marks.map((m) => {
            const i = points.findIndex((p) => p.date === m.date);
            if (i < 0) return null;
            const right = x(i) > width * 0.7;
            return (
              <g key={m.date}>
                <line x1={x(i)} x2={x(i)} y1={16} y2={floor} stroke="rgb(255 255 255 / .22)" strokeDasharray="3 5" />
                <text x={x(i) + (right ? -4 : 4)} y={13} textAnchor={right ? 'end' : 'start'} className="fill-foreground/55 text-[12px]">{m.label}</text>
              </g>
            );
          })}
          {band && <path d={`${path('high')}${path('low', true)}Z`} fill={BODY} fillOpacity=".16" />}
          {seen.length > 1 && <path d={`${path('seen')}L${x(last!)},${floor}L${x(seen[0]!)},${floor}Z`} fill={`url(#${fill})`} />}
          {hasFuture && <path d={path('base')} fill="none" stroke={BODY} strokeWidth="2.5" strokeLinecap="round" strokeDasharray="7 7" />}
          {seen.length > 1 && <path d={path('seen')} fill="none" stroke={LINE} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />}
          {ends.map((i, n) => (
            <text key={i} x={x(i)} y={height - 4} textAnchor={n === 0 ? 'start' : n === ends.length - 1 ? 'end' : 'middle'} className="fill-foreground/50 text-[12px]">
              {i === last && hasFuture ? 'Hoje' : dayName(points[i]!.date)}
            </text>
          ))}
          {now && (
            <>
              <line x1={x(at!)} x2={x(at!)} y1={head} y2={floor} stroke="rgb(255 255 255 / .3)" />
              {(now.seen ?? now.base) != null && <circle cx={x(at!)} cy={y((now.seen ?? now.base)!)} r={5} fill={LINE} stroke="rgb(11 11 12)" strokeWidth={2.5} />}
            </>
          )}
        </svg>
      )}
      {now && (
        <div
          className="glass-float pointer-events-none absolute top-1 z-10 whitespace-nowrap rounded-lg px-3 py-2 text-[13px] leading-[18px]"
          style={at! < points.length / 2 ? { left: x(at!) + 12 } : { right: width - x(at!) + 12 }}
        >
          <p className="text-muted-foreground">{dayName(now.date)}</p>
          <p className="text-[15px] font-semibold tabular-nums">{format(now.seen ?? now.base ?? 0)}</p>
          {now.seen == null && now.low != null && now.high != null && <p className="text-foreground/55">{range[0]} {format(now.low)} · {range[1]} {format(now.high)}</p>}
        </div>
      )}
    </div>
  );
}

/** One number per name, side by side. */
export function Columns({ data, format, label, height = 180, className }: { data: Array<{ name: string; value: number }>; format: (n: number) => string; label: string; height?: number; className?: string }) {
  const top = Math.max(1, ...data.map((d) => d.value));
  return (
    <div role="img" aria-label={`${label}: ${data.map((d) => `${d.name}, ${format(d.value)}`).join('; ')}`} className={cn('flex items-end gap-1.5 sm:gap-2.5', className)} style={{ height }}>
      {data.map((d) => (
        <div key={d.name} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
          <span className="text-[13px] font-medium tabular-nums text-muted-foreground">{format(d.value)}</span>
          <span className="grow-y w-full max-w-12 rounded-t-lg rounded-b-[4px] bg-gradient-to-t from-primary/45 to-primary" style={{ height: `${Math.max(d.value ? 2 : 0.6, (d.value / top) * 72)}%` }} />
          <span className="w-full truncate text-center text-[12px] leading-4 text-foreground/55">{d.name}</span>
        </div>
      ))}
    </div>
  );
}

/** A thin bar: how much of a whole. `hue` when it is not the screen's own. */
export function Meter({ value, hue, tone, className }: { value: number; hue?: number; tone?: 'good' | 'warn'; className?: string }) {
  return (
    <span className={cn('block h-2 overflow-hidden rounded-full bg-foreground/[0.08]', className)} style={hue == null ? undefined : ({ '--hue': hue } as React.CSSProperties)} aria-hidden>
      <span
        className={cn('grow-x block h-full rounded-full transition-[width] duration-700 ease-glide', tone === 'good' ? 'bg-success' : tone === 'warn' ? 'bg-warning' : 'bg-primary')}
        style={{ width: `${Math.max(value > 0 ? 1.5 : 0, Math.min(1, value) * 100)}%` }}
      />
    </span>
  );
}
