'use client';

import { Search, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export function SearchField({ value, onChange, placeholder, className }: { value: string; onChange: (value: string) => void; placeholder: string; className?: string }) {
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute left-4 top-1/2 size-[18px] -translate-y-1/2 text-foreground/50" />
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="h-11 rounded-full pl-11 pr-11" />
      {value && (
        <button type="button" onClick={() => onChange('')} aria-label="Limpar a busca" className="press absolute right-1 top-1 grid size-9 place-items-center rounded-full text-foreground/55 hover:bg-foreground/10 hover:text-foreground">
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}
