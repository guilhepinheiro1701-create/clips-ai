'use client';

import * as React from 'react';
import * as ProgressPrimitive from '@radix-ui/react-progress';
import { cn } from '@/lib/utils';

const Progress = React.forwardRef<
  React.ElementRef<typeof ProgressPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ProgressPrimitive.Root> & {
    indicatorClassName?: string;
    /** Renders a moving stripe for work with no measurable progress. */
    indeterminate?: boolean;
  }
>(({ className, value, indicatorClassName, indeterminate, ...props }, ref) => (
  <ProgressPrimitive.Root
    ref={ref}
    className={cn('relative h-2 w-full overflow-hidden rounded-full bg-muted', className)}
    value={indeterminate ? undefined : (value ?? 0)}
    {...props}
  >
    {indeterminate ? (
      <div className="absolute inset-y-0 w-1/3 animate-[shimmer_1.4s_infinite] rounded-full bg-brand-gradient" />
    ) : (
      <ProgressPrimitive.Indicator
        className={cn('h-full w-full flex-1 rounded-full bg-brand-gradient transition-transform duration-500 ease-out', indicatorClassName)}
        style={{ transform: `translateX(-${100 - (value ?? 0)}%)` }}
      />
    )}
  </ProgressPrimitive.Root>
));
Progress.displayName = ProgressPrimitive.Root.displayName;

export { Progress };
