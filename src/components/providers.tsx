'use client';

import { Toaster } from 'sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ThemeProvider } from '@/components/theme-provider';

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <TooltipProvider delayDuration={300} skipDelayDuration={200}>
        {children}
        <Toaster
          position="bottom-right"
          closeButton
          richColors
          toastOptions={{
            classNames: {
              toast: 'group border-border bg-popover text-popover-foreground shadow-xl',
              description: 'text-muted-foreground',
            },
          }}
        />
      </TooltipProvider>
    </ThemeProvider>
  );
}
