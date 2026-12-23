'use client';

/**
 * Revisão: the clips Claude edited, waiting for the owner. The queue runs
 * along the top; the clip chosen is on the desk under it (detail.tsx). Going
 * on to the next one slides this one away, as the phone's cards do.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Archive, ChevronLeft, ChevronRight, ClipboardCheck, SearchX, Wrench } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { EmptyState } from '@/components/common/empty-state';
import { PageHeader } from '@/components/common/page-header';
import { usePageCommands } from '@/components/layout/page-commands';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { SocialOverview } from '@/features/settings/social';
import { api } from '@/lib/client/api';
import { count } from '@/lib/words';
import { Detail } from './detail';
import { DEFAULT_FILTERS, ReviewFilters, ReviewStrip, applyFilters, isStatus, type Filters } from './review-list';
import type { ReviewItem } from './types';

export function ReviewView() {
  const params = useSearchParams();
  const asked = params.get('status');
  const [items, setItems] = useState<ReviewItem[] | null>(null);
  const [selected, setSelected] = useState<string | null>(params.get('item'));
  const [filters, setFilters] = useState<Filters>({ ...DEFAULT_FILTERS, status: isStatus(asked) ? asked : DEFAULT_FILTERS.status });
  const [social, setSocial] = useState<SocialOverview | null>(null);
  const still = useReducedMotion();
  /** 1 going on, -1 going back: which way the cards travel. */
  const way = useRef(1);

  // Every status at once: the filters and the counters work on the same list.
  const load = useCallback(async () => {
    try {
      setItems((await api.get<{ items: ReviewItem[] }>('/api/review')).items);
    } catch {
      setItems((i) => i ?? []);
    }
  }, []);
  useEffect(() => {
    void load();
    void api.get<SocialOverview>('/api/social').then(setSocial).catch(() => setSocial(null));
  }, [load]);

  // Claude's fixes, new renders and post statuses show up by themselves.
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), 8000);
    return () => clearInterval(t);
  }, [load]);

  const shown = useMemo(() => applyFilters(items ?? [], filters), [items, filters]);
  const projects = useMemo(() => {
    const seen = new Map<string, string>();
    for (const i of items ?? []) seen.set(i.clip.projectId, i.clip.projectName);
    return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [items]);

  // Keep a selection inside what the filters show; when the clip on the desk
  // leaves the list, the one that took its place comes up.
  const at = useRef(0);
  useEffect(() => {
    if (!items) return;
    if (!shown.length) return setSelected(null);
    setSelected((s) => (s && shown.some((i) => i.id === s) ? s : shown[Math.min(at.current, shown.length - 1)]!.id));
  }, [items, shown]);

  const index = shown.findIndex((i) => i.id === selected);
  if (index >= 0) at.current = index;
  const item = index >= 0 ? shown[index]! : null;
  const go = (id: string) => {
    way.current = shown.findIndex((i) => i.id === id) < index ? -1 : 1;
    setSelected(id);
  };
  const prevId = index > 0 ? shown[index - 1]!.id : null;
  const nextId = index >= 0 && index < shown.length - 1 ? shown[index + 1]!.id : null;
  const prev = prevId ? () => go(prevId) : null;
  const next = nextId ? () => go(nextId) : null;
  const replace = (nextItem: ReviewItem) => setItems((list) => (list ?? []).map((i) => (i.id === nextItem.id ? nextItem : i)));

  // J / K move through the queue, as in a mail client, when not typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input,textarea,select,[contenteditable="true"],[role="dialog"]')) return;
      if (e.key === 'j') next?.();
      if (e.key === 'k') prev?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  usePageCommands([
    { id: 'rv-next', label: 'Próximo clipe', icon: ChevronRight, shortcut: 'J', disabled: !next, onSelect: () => next?.() },
    { id: 'rv-prev', label: 'Clipe anterior', icon: ChevronLeft, shortcut: 'K', disabled: !prev, onSelect: () => prev?.() },
    { id: 'rv-f-pending', label: 'Mostrar: para revisar', icon: ClipboardCheck, onSelect: () => setFilters({ ...DEFAULT_FILTERS, status: 'pending' }) },
    { id: 'rv-f-fix', label: 'Mostrar: ajustando', icon: Wrench, onSelect: () => setFilters({ ...DEFAULT_FILTERS, status: 'fix_requested' }) },
    { id: 'rv-f-archived', label: 'Mostrar: arquivados', icon: Archive, onSelect: () => setFilters({ ...DEFAULT_FILTERS, status: 'archived' }) },
    { id: 'rv-f-clear', label: 'Limpar filtros', icon: SearchX, onSelect: () => setFilters(DEFAULT_FILTERS) },
  ]);

  const waiting = items?.filter((i) => i.status === 'pending').length ?? 0;
  const far = still ? 0 : 90;

  return (
    <div className="space-y-5">
      <PageHeader title="Revisão" description={items === null ? undefined : waiting ? `${count(waiting, 'clipe')} esperando você` : 'Tudo em dia'} />
      {items === null ? (
        <Waiting />
      ) : items.length === 0 ? (
        <EmptyState icon={ClipboardCheck} title="Nada para revisar" description="Peça ao Claude para editar clipes e mandar para a revisão. Eles chegam aqui." />
      ) : (
        <>
          <ReviewFilters items={items} filters={filters} onChange={setFilters} projects={projects} />
          {item ? (
            <>
              <ReviewStrip items={shown} selected={selected} onSelect={go} />
              <AnimatePresence mode="popLayout" initial={false} custom={way.current}>
                <motion.div
                  key={item.id}
                  custom={way.current}
                  variants={{
                    in: (w: number) => ({ opacity: 0, x: far * w, rotate: still ? 0 : 1.5 * w }),
                    on: { opacity: 1, x: 0, rotate: 0 },
                    out: (w: number) => ({ opacity: 0, x: -far * w, rotate: still ? 0 : -1.5 * w }),
                  }}
                  initial="in" animate="on" exit="out"
                  transition={{ type: 'spring', bounce: 0.12, duration: 0.45 }}
                >
                  <Detail item={item} social={social} onItem={replace} onPrev={prev} onNext={next} position={{ index, total: shown.length }} />
                </motion.div>
              </AnimatePresence>
            </>
          ) : (
            <EmptyState icon={SearchX} title="Nenhum clipe assim" description="Mude os filtros para ver outros." action={<Button variant="outline" onClick={() => setFilters(DEFAULT_FILTERS)}>Limpar filtros</Button>} />
          )}
        </>
      )}
    </div>
  );
}

function Waiting() {
  return (
    <div className="space-y-5">
      <Skeleton className="h-[52px] w-full max-w-xl rounded-full" />
      <div className="flex gap-2 overflow-hidden">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-[88px] w-[210px] shrink-0 rounded-2xl" />)}</div>
      <div className="grid gap-8 lg:grid-cols-[380px_minmax(0,1fr)]">
        <Skeleton className="h-[560px] rounded-2xl" />
        <div className="space-y-5"><Skeleton className="h-9 w-3/4" /><Skeleton className="h-14 rounded-full" /><Skeleton className="h-72 rounded-2xl" /></div>
      </div>
    </div>
  );
}
