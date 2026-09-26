'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { FolderKanban, Plus, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import AnimatedTabs from '@/components/smoothui/animated-tabs';
import { BlurFade } from '@/components/magicui/blur-fade';
import { ProjectCardSkeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { ProjectCard, type ProjectCardData } from './project-card';
import { api, describeError } from '@/lib/client/api';

interface ProjectsResponse {
  items: ProjectCardData[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number; hasMore: boolean };
}

const FILTERS = [
  { value: 'ALL', label: 'All' },
  { value: 'PROCESSING', label: 'Processing' },
  { value: 'READY', label: 'Ready' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'FAILED', label: 'Failed' },
] as const;

export function ProjectsView() {
  const [items, setItems] = useState<ProjectCardData[]>([]);
  const [pagination, setPagination] = useState<ProjectsResponse['pagination'] | null>(null);
  const [status, setStatus] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);

  // Debounce so typing does not fire a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setError(null);
      const params = new URLSearchParams({
        page: String(page),
        pageSize: '12',
        status,
        ...(debouncedSearch ? { q: debouncedSearch } : {}),
      });
      const data = await api.get<ProjectsResponse>(`/api/projects?${params}`);
      setItems(data.items);
      setPagination(data.pagination);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [page, status, debouncedSearch]);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep processing cards moving without hammering the API.
  const hasProcessing = useMemo(() => items.some((i) => i.status === 'PROCESSING'), [items]);
  useEffect(() => {
    if (!hasProcessing) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 4000);
    return () => clearInterval(timer);
  }, [hasProcessing, load]);

  const isFiltered = status !== 'ALL' || debouncedSearch.length > 0;

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        title="Projects"
        description="Every video you have uploaded, and the clips generated from it."
        actions={
          <Button asChild variant="gradient">
            <Link href="/projects/new">
              <Plus className="size-4" />
              New project
            </Link>
          </Button>
        }
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="w-full overflow-x-auto no-scrollbar sm:w-auto">
          <AnimatedTabs
            variant="pill"
            layoutId="project-status"
            activeTab={status}
            onChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
            tabs={FILTERS.map((f) => ({ id: f.value, label: f.label }))}
          />
        </div>

        <div className="relative sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search projects"
            className="pl-9 pr-9"
            aria-label="Search projects"
          />
          {search && (
            <button
              onClick={() => setSearch('')}
              className="absolute right-0 top-0 grid h-10 w-9 place-items-center text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {error ? (
        <ErrorState title={error.title} message={error.message} onRetry={() => void load()} />
      ) : loading && items.length === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <ProjectCardSkeleton key={i} />
          ))}
        </div>
      ) : items.length === 0 ? (
        isFiltered ? (
          <EmptyState
            icon={Search}
            title="No matching projects"
            description="Try a different search term or clear the filters."
            action={
              <Button
                variant="outline"
                onClick={() => {
                  setSearch('');
                  setStatus('ALL');
                }}
              >
                Clear filters
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={FolderKanban}
            title="No projects yet"
            description="Create your first AI-powered clip from a long-form video."
            action={
              <Button asChild variant="gradient">
                <Link href="/projects/new">
                  <Plus className="size-4" />
                  Create project
                </Link>
              </Button>
            }
          />
        )
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {items.map((project, i) => (
              <BlurFade key={project.id} delay={Math.min(i, 8) * 0.04}>
                <ProjectCard
                  project={project}
                  onDeleted={(id) => setItems((prev) => prev.filter((p) => p.id !== id))}
                />
              </BlurFade>
            ))}
          </div>

          {pagination && pagination.totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-border pt-4">
              <p className="text-sm text-muted-foreground">
                Page {pagination.page} of {pagination.totalPages} · {pagination.total} projects
              </p>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!pagination.hasMore || loading}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
