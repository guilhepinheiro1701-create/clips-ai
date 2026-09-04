import { cn } from '@/lib/utils';

export function Logo({ className, showWordmark = true }: { className?: string; showWordmark?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <span className="relative grid size-8 shrink-0 place-items-center rounded-lg bg-brand-gradient shadow-lg shadow-primary/25">
        <svg viewBox="0 0 24 24" className="size-4 text-white" fill="currentColor" aria-hidden>
          <path d="M9 7.5v9l7-4.5-7-4.5z" />
        </svg>
      </span>
      {showWordmark && (
        <span className="text-[15px] font-semibold tracking-tight">
          Clip<span className="text-brand-gradient">Forge</span>
        </span>
      )}
    </span>
  );
}
