'use client';

/**
 * A number that animates digit by digit when it changes (NumberFlow).
 *
 * Used for scores, progress and stats: values that move while the user
 * watches. With `countUp` it also rolls up from zero on first paint, which is
 * what a stat card wants and a live progress label does not. NumberFlow
 * already honours prefers-reduced-motion, falling back to a plain swap.
 */
import { useEffect, useState } from 'react';
import NumberFlow, { type Format } from '@number-flow/react';
import { cn } from '@/lib/utils';

export function AnimatedNumber({
  value,
  decimals = 0,
  countUp = false,
  prefix,
  suffix,
  format,
  className,
}: {
  value: number;
  decimals?: number;
  /** Roll up from 0 on mount instead of showing the value straight away. */
  countUp?: boolean;
  prefix?: string;
  suffix?: string;
  /** Overrides the fixed-decimals default. */
  format?: Format;
  className?: string;
}) {
  const [shown, setShown] = useState(countUp ? 0 : value);
  useEffect(() => {
    setShown(value);
  }, [value]);

  return (
    <NumberFlow
      value={Number.isFinite(shown) ? shown : 0}
      prefix={prefix}
      suffix={suffix}
      // Same locale as the rest of the UI's numbers, whatever the browser's.
      locales="pt-BR"
      format={format ?? { minimumFractionDigits: decimals, maximumFractionDigits: decimals }}
      className={cn('tabular-nums', className)}
    />
  );
}
