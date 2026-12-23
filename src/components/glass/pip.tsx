/** Pip, ClipForge's play mark with a face, and the small glossy icons made of the same stuff. */
import { useId } from 'react';
import { cn } from '@/lib/utils';

export function Pip({ size = 38, className }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, '');
  // A play triangle so round it is nearly a pebble: the stroke does the rounding.
  const body = { d: 'M30 27V73L71 50Z', strokeWidth: 36, strokeLinejoin: 'round' as const };
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className={cn('shrink-0', className)} aria-hidden>
      <defs>
        <linearGradient id={`${id}a`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="9" y2="91">
          <stop offset="0" stopColor="oklch(0.84 0.1 var(--hue))" />
          <stop offset=".42" stopColor="oklch(0.74 0.15 var(--hue))" />
          <stop offset="1" stopColor="oklch(0.53 0.19 var(--hue))" />
        </linearGradient>
        <radialGradient id={`${id}b`} gradientUnits="userSpaceOnUse" cx="40" cy="40" r="60">
          <stop offset=".72" stopColor="oklch(0.53 0.19 var(--hue) / 0)" />
          <stop offset="1" stopColor="oklch(0.53 0.19 var(--hue) / .55)" />
        </radialGradient>
        <radialGradient id={`${id}c`} gradientUnits="userSpaceOnUse" cx="27" cy="20" r="36">
          <stop offset="0" stopColor="#fff" stopOpacity=".5" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      {['a', 'b', 'c'].map((k) => (
        <path key={k} {...body} fill={`url(#${id}${k})`} stroke={`url(#${id}${k})`} />
      ))}
      <g className="origin-[43px_47px] animate-blink">
        {[33, 53].map((x) => (
          <g key={x}>
            <ellipse cx={x} cy="47" rx="4.25" ry="7.5" fill="#15131c" />
            <circle cx={x + 1.2} cy="43" r="1.7" fill="#fff" fillOpacity=".92" />
          </g>
        ))}
      </g>
    </svg>
  );
}

export function Gem({
  icon: Icon,
  size = 46,
  hue,
  className,
}: {
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  size?: number;
  hue?: number;
  className?: string;
}) {
  return (
    <span
      className={cn('gem grid shrink-0 place-items-center', className)}
      style={{ width: size, height: size, borderRadius: size * 0.3, ...(hue != null && { '--hue': hue }) } as React.CSSProperties}
      aria-hidden
    >
      <Icon style={{ width: size * 0.5, height: size * 0.5 }} />
    </span>
  );
}
