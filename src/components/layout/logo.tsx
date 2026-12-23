import { Pip } from '@/components/glass/pip';
import { cn } from '@/lib/utils';

export function Logo({ className, showWordmark = true, size = 36 }: { className?: string; showWordmark?: boolean; size?: number }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5', className)}>
      <Pip size={size} />
      {showWordmark && <span className="text-[22px] font-semibold leading-7 tracking-[-0.02em]">ClipForge</span>}
    </span>
  );
}
