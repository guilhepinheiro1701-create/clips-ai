'use client';

/**
 * The Revisão queue: stats, filters and the list of clips waiting on the owner.
 *
 * Filtering happens here, on the items already loaded (the queue is capped
 * at the 100 most recent), so every change is instant and needs no request.
 */
import { AnimatePresence, motion } from 'motion/react';
import { Facebook, Film, Instagram, MessageSquareWarning, Music2, Search, X, Youtube } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { MediaImage } from '@/components/common/media-image';
import { localFileUrl } from '@/lib/client/media';
import { cn } from '@/lib/utils';
import {
  PLATFORMS,
  POST_STATUS_LABEL,
  SHORT_LABEL,
  STATUS_LABEL,
  clock,
  isLive,
  openNotesOf,
  relativeTime,
  type Platform,
  type ReviewItem,
  type ReviewStatus,
} from './types';

export const PLATFORM_ICON: Record<Platform, React.ComponentType<{ className?: string }>> = {
  youtube: Youtube,
  tiktok: Music2,
  instagram: Instagram,
  facebook: Facebook,
};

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

/** Counts across every loaded item, whatever the filters, so the chips never lie. One click filters by it. */
export function ReviewStats({ items, status, onStatus }: { items: ReviewItem[]; status: StatusFilter; onStatus: (s: StatusFilter) => void }) {
  const count = (s: ReviewStatus) => items.filter((i) => i.status === s).length;
  const posted = items.filter((i) => PLATFORMS.some((p) => i.posts[p]?.status === 'published')).length;
  const chips: Array<{ key: StatusFilter; label: string; value: number; dot: string }> = [
    { key: 'pending', label: 'Para revisar', value: count('pending'), dot: 'bg-primary' },
    { key: 'fix_requested', label: 'Correção', value: count('fix_requested'), dot: 'bg-warning' },
    { key: 'approved', label: 'Aprovados', value: count('approved'), dot: 'bg-success' },
    { key: 'archived', label: 'Arquivados', value: count('archived'), dot: 'bg-muted-foreground/40' },
  ];
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtrar por status">
      {chips.map((c) => {
        const active = c.key === status;
        return (
          <button
            key={c.key}
            type="button"
            aria-pressed={active}
            onClick={() => onStatus(active ? 'open' : c.key)}
            className={cn(
              'inline-flex h-8 items-center gap-2 rounded-full border border-border bg-card px-3 text-xs transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]',
              active && 'border-foreground/40 bg-accent',
            )}
          >
            <span className={cn('size-2 rounded-full', c.dot)} aria-hidden />
            <span className="text-muted-foreground">{c.label}</span>
            <AnimatedNumber value={c.value} className="font-semibold" />
          </button>
        );
      })}
      <span className="ml-auto text-xs text-muted-foreground">
        <AnimatedNumber value={posted} className="font-semibold text-foreground" /> já postados
      </span>
    </div>
  );
}

export function ReviewFilters({
  filters,
  onChange,
  projects,
  shown,
  total,
}: {
  filters: Filters;
  onChange: (f: Filters) => void;
  projects: Array<{ id: string; name: string }>;
  shown: number;
  total: number;
}) {
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => onChange({ ...filters, [k]: v });
  const changed = (Object.keys(DEFAULT_FILTERS) as Array<keyof Filters>).filter((k) => filters[k] !== DEFAULT_FILTERS[k]).length;

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={filters.q}
          onChange={(e) => set('q', e.target.value)}
          placeholder="Buscar por título, projeto ou recado…"
          className="pl-9"
          aria-label="Buscar na revisão"
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Select value={filters.status} onValueChange={(v) => set('status', v as StatusFilter)}>
          <SelectTrigger aria-label="Status" className="h-9 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="open">Abertos</SelectItem>
            <SelectItem value="pending">Para revisar</SelectItem>
            <SelectItem value="fix_requested">Correção pedida</SelectItem>
            <SelectItem value="approved">Aprovados</SelectItem>
            <SelectItem value="archived">Arquivados</SelectItem>
            <SelectItem value="all">Todos</SelectItem>
          </SelectContent>
        </Select>
        <Select value={filters.project} onValueChange={(v) => set('project', v)}>
          <SelectTrigger aria-label="Projeto ou campanha" className="h-9 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os projetos</SelectItem>
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filters.platform} onValueChange={(v) => set('platform', v)}>
          <SelectTrigger aria-label="Rede" className="h-9 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Qualquer rede</SelectItem>
            {PLATFORMS.flatMap((p) => [
              <SelectItem key={`${p}:missing`} value={`${p}:missing`}>
                Falta no {SHORT_LABEL[p]}
              </SelectItem>,
              <SelectItem key={`${p}:posted`} value={`${p}:posted`}>
                Já no {SHORT_LABEL[p]}
              </SelectItem>,
            ])}
          </SelectContent>
        </Select>
        <Select value={filters.date} onValueChange={(v) => set('date', v as DateFilter)}>
          <SelectTrigger aria-label="Data" className="h-9 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Qualquer data</SelectItem>
            <SelectItem value="today">Hoje</SelectItem>
            <SelectItem value="7d">Últimos 7 dias</SelectItem>
            <SelectItem value="30d">Últimos 30 dias</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center justify-between gap-2">
        <Select value={filters.sort} onValueChange={(v) => set('sort', v as SortOrder)}>
          <SelectTrigger aria-label="Ordenar" className="h-8 w-auto gap-2 border-none px-2 text-xs text-muted-foreground shadow-none">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="recent">Mais recentes</SelectItem>
            <SelectItem value="oldest">Mais antigos</SelectItem>
            <SelectItem value="score">Maior score</SelectItem>
            <SelectItem value="notes">Mais notas abertas</SelectItem>
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground">
          <AnimatedNumber value={shown} /> de <AnimatedNumber value={total} />
        </span>
        {changed > 0 && (
          <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => onChange(DEFAULT_FILTERS)}>
            <X className="size-3.5" /> Limpar
          </Button>
        )}
      </div>
    </div>
  );
}

export function ReviewQueue({ items, selected, onSelect }: { items: ReviewItem[]; selected: string | null; onSelect: (id: string) => void }) {
  return (
    <ul className="space-y-0.5" role="listbox" aria-label="Clips para revisar">
      <AnimatePresence initial={false}>
        {items.map((i) => (
          <motion.li
            key={i.id}
            layout
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <QueueCard item={i} active={i.id === selected} onSelect={() => onSelect(i.id)} />
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}

function QueueCard({ item, active, onSelect }: { item: ReviewItem; active: boolean; onSelect: () => void }) {
  const open = openNotesOf(item).length;
  return (
    <button
      type="button"
      role="option"
      aria-selected={active}
      onClick={onSelect}
      className={cn(
        'group flex w-full gap-2.5 rounded-lg border border-transparent p-1.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active && 'border-border bg-accent',
      )}
    >
      <div className="relative h-14 w-8 shrink-0 overflow-hidden rounded bg-muted">
        <MediaImage
          src={item.clip.thumbnailKey ? localFileUrl(item.clip.thumbnailKey) : null}
          loading="lazy"
          className="size-full object-cover"
          fallback={
            <div className="grid size-full place-items-center">
              <Film className="size-3.5 text-muted-foreground/50" />
            </div>
          }
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-between gap-1">
        <span className="line-clamp-2 text-[13px] font-medium leading-snug">{item.clip.title}</span>
        <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className={cn('size-1.5 shrink-0 rounded-full', DOT[item.status])} aria-label={STATUS_LABEL[item.status]} title={STATUS_LABEL[item.status]} />
          <span className="truncate">{item.clip.projectName}</span>
          {open > 0 && (
            <span className="inline-flex shrink-0 items-center gap-0.5 text-warning" title={`${open} nota(s) aberta(s)`}>
              <MessageSquareWarning className="size-3" />
              {open}
            </span>
          )}
          <span className="ml-auto flex shrink-0 items-center gap-0.5">
            {PLATFORMS.map((p) => {
              const Icon = PLATFORM_ICON[p];
              const post = item.posts[p];
              return (
                <Icon
                  key={p}
                  aria-label={`${SHORT_LABEL[p]}: ${post ? (POST_STATUS_LABEL[post.status] ?? post.status) : 'não postado'}`}
                  className={cn(
                    'size-3',
                    !post && 'text-muted-foreground/30',
                    post?.status === 'published' && 'text-success',
                    post && ['scheduled', 'posting', 'processing'].includes(post.status) && 'text-primary',
                    post?.status === 'failed' && 'text-destructive',
                  )}
                />
              );
            })}
          </span>
        </span>
        <span className="text-[10px] tabular-nums text-muted-foreground/80">
          {clock(item.clip.durationSec)} · {relativeTime(item.updatedAt)}
          {item.clip.score !== null && ` · score ${Math.round(item.clip.score)}`}
        </span>
      </div>
    </button>
  );
}

const DOT: Record<ReviewStatus, string> = {
  pending: 'bg-primary',
  fix_requested: 'bg-warning',
  approved: 'bg-success',
  archived: 'bg-muted-foreground/40',
};
