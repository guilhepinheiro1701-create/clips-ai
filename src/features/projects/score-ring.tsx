'use client';

import { useEffect, useState } from 'react';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { cn } from '@/lib/utils';

/**
 * The virality score, drawn as a ring.
 * Colour is derived from the score itself, so a weak clip never looks strong.
 */
export function ScoreRing({
  score,
  size = 44,
  strokeWidth = 4,
  className,
  showLabel = true,
}: {
  score: number;
  size?: number;
  strokeWidth?: number;
  className?: string;
  showLabel?: boolean;
}) {
  const clamped = Math.max(0, Math.min(100, score));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  // Drawn from empty on first paint, in step with the number rolling up.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => setDrawn(true), []);
  const offset = circumference - ((drawn ? clamped : 0) / 100) * circumference;

  const color =
    // Ink strength, not hue: the better the score, the darker (or, in dark mode, brighter) the ring.
    clamped >= 80
      ? 'hsl(var(--foreground))'
      : clamped >= 60
        ? 'hsl(var(--foreground) / 0.72)'
        : clamped >= 40
          ? 'hsl(var(--muted-foreground))'
          : 'hsl(var(--muted-foreground) / 0.55)';

  return (
    <div
      className={cn('relative shrink-0', className)}
      style={{ width: size, height: size }}
      role="img"
      aria-label={`Virality score ${Math.round(clamped)} out of 100`}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="hsl(var(--muted))"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          className="transition-[stroke-dashoffset] duration-700 ease-out"
        />
      </svg>
      {showLabel && (
        <span
          className="absolute inset-0 grid place-items-center text-[11px] font-bold tabular"
          style={{ color }}
        >
          <AnimatedNumber value={Math.round(clamped)} countUp />
        </span>
      )}
    </div>
  );
}
