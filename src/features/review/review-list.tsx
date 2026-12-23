'use client';

/**
 * The Revisão queue: the filters, and the clips as a strip of posters.
 *
 * Filtering happens here, on the items already loaded (the queue is capped
 * at the 100 most recent), so every change is instant and needs no request.
 */
import { useEffect, useRef } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { SearchField } from '@/components/common/search-field';
import { Labelled, Poster, Segments, Status } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { localFileUrl } from '@/lib/client/media';
import { cn, formatRelativeTime } from '@/lib/utils';
import { PLATFORMS, SHORT_LABEL, STATUS_LABEL, STATUS_TONE, isLive, openNotesOf, type Platform, type ReviewItem, type ReviewStatus } from './types';

export type StatusFilter = 'open' | ReviewStatus | 'all';
export type DateFilter = 'any' | 'today' | '7d' | '30d';
export type SortOrder = 'recent' | 'oldest' | 'score' | 'notes';

export interface Filters {
  q: string;
  status: StatusFilter;
  project: string;
  /** 'any', or `${platform}:posted` / `${platform}:missing`. */
  platform: string;
  date: DateFilter;
  sort: SortOrder;
}

export const DEFAULT_FILTERS: Filters = { q: '', status: 'open', project: 'all', platform: 'any', date: 'any', sort: 'recent' };
export const isStatus = (v: string | null): v is StatusFilter => v != null && ['open', 'pending', 'fix_requested', 'approved', 'archived', 'all'].includes(v);

const DAY = 86_400_000;

export function applyFilters(items: ReviewItem[], f: Filters): ReviewItem[] {
  const q = f.q.trim().toLowerCase();
  const since =
    f.date === 'today' ? new Date(new Date().setHours(0, 0, 0, 0)).getTime() : f.date === '7d' ? Date.now() - 7 * DAY : f.date === '30d' ? Date.now() - 30 * DAY : 0;
  const [platform, want] = f.platform.split(':') as [Platform | 'any', 'posted' | 'missing' | undefined];

  const out = items.filter((i) => {
    if (f.status === 'open' ? i.status === 'archived' : f.status !== 'all' && i.status !== f.status) return false;
    if (f.project !== 'all' && i.clip.projectId !== f.project) return false;
    if (platform !== 'any' && want && isLive(i, platform) !== (want === 'posted')) return false;
    if (since && new Date(i.updatedAt).getTime() < since) return false;
    if (q && !`${i.clip.title} ${i.clip.projectName} ${i.message ?? ''}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const time = (i: ReviewItem) => new Date(i.updatedAt).getTime();
  return out.sort((a, b) =>
    f.sort === 'oldest'
      ? time(a) - time(b)
      : f.sort === 'score'
        ? (b.clip.score ?? -1) - (a.clip.score ?? -1)
        : f.sort === 'notes'
          ? openNotesOf(b).length - openNotesOf(a).length || time(b) - time(a)
          : time(b) - time(a),
  );
}

export function ReviewFilters({ items, filters, onChange, projects }: {
  items: ReviewItem[];
  filters: Filters;
  onChange: (f: Filters) => void;
  projects: Array<{ id: string; name: string }>;
}) {
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => onChange({ ...filters, [k]: v });
  // Counted over every item, whatever the other filters, so the numbers never lie.
  const n = (s: ReviewStatus) => items.filter((i) => i.status === s).length;
  const extra = (['project', 'platform', 'date', 'sort'] as const).filter((k) => filters[k] !== DEFAULT_FILTERS[k]).length;
  return (
    <div className="flex flex-col gap-2.5 xl:flex-row xl:items-center">
      <Segments
        label="Situação" value={filters.status} onChange={(v) => set('status', v)}
        options={[
          { value: 'open', label: 'Abertos' },
          { value: 'pending', label: 'Para revisar', count: n('pending') },
          { value: 'fix_requested', label: 'Ajustando', count: n('fix_requested') },
          { value: 'approved', label: 'Aprovados', count: n('approved') },
          { value: 'archived', label: 'Arquivados', count: n('archived') },
        ]}
      />
      <div className="flex flex-1 gap-2.5">
        <SearchField value={filters.q} onChange={(q) => set('q', q)} placeholder="Buscar clipe" className="min-w-0 flex-1" />
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="icon" aria-label={extra ? `Filtros, ${extra} ligados` : 'Filtros'} className="relative">
              <SlidersHorizontal />
              {extra > 0 && <span className="absolute right-1 top-1 size-2.5 rounded-full bg-primary" aria-hidden />}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 space-y-3.5 p-4">
            <Pick label="Projeto" value={filters.project} onChange={(v) => set('project', v)} options={[['all', 'Todos'], ...projects.map((p) => [p.id, p.name] as const)]} />
            <Pick label="Rede" value={filters.platform} onChange={(v) => set('platform', v)} options={[['any', 'Qualquer'], ...PLATFORMS.flatMap((p) => [[`${p}:missing`, `Falta no ${SHORT_LABEL[p]}`], [`${p}:posted`, `Já no ${SHORT_LABEL[p]}`]] as const)]} />
            <Pick label="Data" value={filters.date} onChange={(v) => set('date', v as DateFilter)} options={[['any', 'Qualquer'], ['today', 'Hoje'], ['7d', 'Últimos 7 dias'], ['30d', 'Últimos 30 dias']]} />
            <Pick label="Ordem" value={filters.sort} onChange={(v) => set('sort', v as SortOrder)} options={[['recent', 'Mais recentes'], ['oldest', 'Mais antigos'], ['score', 'Maior score'], ['notes', 'Mais notas abertas']]} />
            {extra > 0 && <Button variant="secondary" className="w-full" onClick={() => onChange({ ...DEFAULT_FILTERS, q: filters.q, status: filters.status })}>Limpar filtros</Button>}
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: ReadonlyArray<readonly [string, string]> }) {
  return (
    <Labelled label={label}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label}><SelectValue /></SelectTrigger>
        <SelectContent>{options.map(([v, name]) => <SelectItem key={v} value={v}>{name}</SelectItem>)}</SelectContent>
      </Select>
    </Labelled>
  );
}

/** The queue as posters in a row; the one on the desk is lit and kept in view. */
export function ReviewStrip({ items, selected, onSelect }: { items: ReviewItem[]; selected: string | null; onSelect: (id: string) => void }) {
  const strip = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const box = strip.current;
    const card = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (box && card) box.scrollTo({ left: card.offsetLeft - (box.clientWidth - card.offsetWidth) / 2, behavior: 'smooth' });
  }, [selected]);
  return (
    <ul ref={strip} role="listbox" aria-label="Clipes para revisar" className="no-scrollbar relative -mx-4 flex gap-1.5 overflow-x-auto px-4 py-1 sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
      {items.map((i) => {
        const on = i.id === selected;
        const notes = openNotesOf(i).length;
        return (
          <li key={i.id} role="presentation" className="shrink-0">
            <button
              type="button" role="option" aria-selected={on} onClick={() => onSelect(i.id)}
              title={`${i.clip.title}, ${formatRelativeTime(i.updatedAt)}`}
              className={cn('press flex w-[210px] items-center gap-3 rounded-2xl p-2 text-left', on ? 'bg-primary/15 shadow-[inset_0_0_0_1.5px_oklch(0.74_0.15_var(--hue))]' : 'hover:bg-foreground/[0.06]')}
            >
              <Poster src={i.clip.thumbnailKey ? localFileUrl(i.clip.thumbnailKey) : null} className="h-[72px] w-[42px] rounded-lg" />
              <span className="min-w-0 flex-1 space-y-1">
                <span className="line-clamp-2 text-[13px] font-medium leading-[17px]">{i.clip.title || 'Clipe sem título'}</span>
                <Status tone={STATUS_TONE[i.status]} className="text-[12px] leading-4">{notes && i.status !== 'archived' ? `${notes} ${notes === 1 ? 'nota' : 'notas'}` : STATUS_LABEL[i.status]}</Status>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
