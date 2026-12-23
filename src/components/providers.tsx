'use client';

import { Toaster } from 'sonner';
import { TooltipProvider } from '@/components/ui/tooltip';

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <TooltipProvider delayDuration={300} skipDelayDuration={200}>
      {children}
      <Toaster
        theme="dark"
        position="top-center"
        closeButton
        toastOptions={{
          classNames: {
            toast: '!glass-float !rounded-xl !border-0 !px-4 !py-3.5 !font-sans !text-[15px] !text-foreground',
            description: '!text-muted-foreground',
            actionButton: '!rounded-full !bg-primary !px-3 !font-semibold !text-primary-foreground',
            cancelButton: '!rounded-full !bg-foreground/10 !px-3 !text-foreground',
            closeButton: '!border-0 !bg-raised !text-foreground',
            success: '[&_[data-icon]]:!text-success',
            error: '[&_[data-icon]]:!text-destructive',
            warning: '[&_[data-icon]]:!text-warning',
          },
        }}
      />
    </TooltipProvider>
  );
}
