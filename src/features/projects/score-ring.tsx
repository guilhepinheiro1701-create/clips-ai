'use client';

import { useEffect, useState } from 'react';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { cn } from '@/lib/utils';

/** The score as a ring. Its strength follows the score, so a weak clip never looks strong. */
export function ScoreRing({ score, size = 44, strokeWidth = 4, className, showLabel = true }: { score: number; size?: number; strokeWidth?: number; className?: string; showLabel?: boolean }) {
  const shown = Math.max(0, Math.min(100, score));
  const r = (size - strokeWidth) / 2;
  const round = 2 * Math.PI * r;
  // Drawn from empty on first paint, in step with the number rolling up.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => setDrawn(true), []);
  const color = `oklch(${shown >= 80 ? '0.84 0.10' : '0.74 0.15'} var(--hue) / ${shown >= 60 ? 1 : shown >= 40 ? 0.7 : 0.45})`;
  return (
    <div className={cn('relative shrink-0', className)} style={{ width: size, height: size }} role="img" aria-label={`Score ${Math.round(shown)} de 100`}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgb(255 255 255 / .14)" strokeWidth={strokeWidth} />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={strokeWidth} strokeDasharray={round}
          strokeDashoffset={round * (1 - (drawn ? shown : 0) / 100)} strokeLinecap="round" className="transition-[stroke-dashoffset] duration-700 ease-glide"
        />
      </svg>
      {showLabel && (
        <span className="absolute inset-0 grid place-items-center text-[12px] font-semibold tabular-nums">
          <AnimatedNumber value={Math.round(shown)} countUp />
        </span>
      )}
    </div>
  );
}
