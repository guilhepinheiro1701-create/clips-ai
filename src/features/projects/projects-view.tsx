'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { FolderKanban, Plus, Search } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { SearchField } from '@/components/common/search-field';
import { Segments } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { ProjectCardSkeleton } from '@/components/ui/skeleton';
import { api, describeError } from '@/lib/client/api';
import { count } from '@/lib/words';
import { ProjectCard, type ProjectCardData } from './project-card';

interface ProjectsResponse {
  items: ProjectCardData[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number; hasMore: boolean };
}

const FILTERS = [
  { value: 'ALL', label: 'Todos' },
  { value: 'PROCESSING', label: 'Processando' },
  { value: 'READY', label: 'Prontos' },
  { value: 'DRAFT', label: 'Rascunhos' },
  { value: 'FAILED', label: 'Falharam' },
] as const;

export function ProjectsView() {
  const [items, setItems] = useState<ProjectCardData[]>([]);
  const [pagination, setPagination] = useState<ProjectsResponse['pagination'] | null>(null);
  const [status, setStatus] = useState<(typeof FILTERS)[number]['value']>('ALL');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);

  // Wait for a pause in the typing rather than asking on every key.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '18', status, ...(query ? { q: query } : {}) });
      const data = await api.get<ProjectsResponse>(`/api/projects?${params}`);
      setItems(data.items);
      setPagination(data.pagination);
      setError(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [page, status, query]);
  useEffect(() => void load(), [load]);

  // Keep the rings moving while something is being worked on.
  const working = useMemo(() => items.some((i) => i.status === 'PROCESSING'), [items]);
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => document.visibilityState === 'visible' && void load(), 4000);
    return () => clearInterval(timer);
  }, [working, load]);

  const filtered = status !== 'ALL' || query.length > 0;
  const newProject = <Button asChild><Link href="/projects/new"><Plus /> Novo projeto</Link></Button>;

  return (
    <div className="space-y-5">
      <PageHeader title="Projetos" description={pagination ? count(pagination.total, 'projeto') : undefined} actions={newProject} />
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Segments label="Situação" options={FILTERS} value={status} onChange={(v) => { setStatus(v); setPage(1); }} />
        <SearchField value={search} onChange={setSearch} placeholder="Buscar projeto" className="lg:w-72" />
      </div>

      {error ? (
        <ErrorState title={error.title} message={error.message} onRetry={() => void load()} />
      ) : loading && items.length === 0 ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <ProjectCardSkeleton key={i} />)}</div>
      ) : items.length === 0 ? (
        filtered ? (
          <EmptyState icon={Search} title="Nenhum projeto assim" description="Tente outra palavra ou limpe os filtros." action={<Button variant="outline" onClick={() => { setSearch(''); setStatus('ALL'); }}>Limpar filtros</Button>} />
        ) : (
          <EmptyState icon={FolderKanban} title="Nenhum projeto ainda" description="Envie um vídeo longo ou cole um link. Os clipes saem sozinhos." action={newProject} />
        )
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {items.map((p) => <ProjectCard key={p.id} project={p} onDeleted={(id) => setItems((prev) => prev.filter((x) => x.id !== id))} />)}
          </div>
          {pagination && pagination.totalPages > 1 && (
            <div className="flex items-center justify-between gap-3 pt-2">
              <p className="px-2 text-[13px] text-muted-foreground">Página {pagination.page} de {pagination.totalPages}</p>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>Anterior</Button>
                <Button variant="outline" size="sm" disabled={!pagination.hasMore || loading} onClick={() => setPage((p) => p + 1)}>Próxima</Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
