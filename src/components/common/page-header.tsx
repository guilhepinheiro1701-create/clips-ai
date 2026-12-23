import { cn } from '@/lib/utils';

export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-4 sm:flex-nowrap', className)}>
      <div className="min-w-0 max-w-full pl-1.5">
        <h1 className="text-[30px] font-semibold leading-9 tracking-[-0.028em]">{title}</h1>
        {description && (
          <p className="mt-1.5 max-w-2xl text-[15px] leading-[22px] text-muted-foreground">{description}</p>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
