'use client';

/**
 * Thumbnail management.
 *
 * Every clip's cover frame in one place, with a scrubber to pick a better one.
 * The captured frame goes through the clip's reframe plan, so what you pick is
 * what viewers see — the same crop as the rendered video.
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Camera, Clapperboard, ImageIcon, Loader2, Plus, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Slider } from '@/components/ui/slider';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { PageHeader } from '@/components/common/page-header';
import { MediaImage } from '@/components/common/media-image';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { ScoreRing } from '@/features/projects/score-ring';
import { api, describeError } from '@/lib/client/api';
import { useAsync } from '@/hooks/use-async';
import { localFileUrl } from '@/lib/client/media';
import { clamp, formatDuration, formatTimecode } from '@/lib/utils';
import type { ClipDto } from '@/services/clips';

type ClipRow = ClipDto & { project: { id: string; name: string } };

interface ClipsResponse {
  items: ClipRow[];
  pagination: { page: number; totalPages: number; total: number; hasMore: boolean };
}

export function ThumbnailsView() {
  const [items, setItems] = useState<ClipRow[]>([]);
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [projectFilter, setProjectFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<ClipsResponse['pagination'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [editing, setEditing] = useState<ClipRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setError(null);
      const params = new URLSearchParams({
        page: String(page),
        pageSize: '24',
        sort: 'recent',
        ...(projectFilter !== 'all' ? { projectId: projectFilter } : {}),
      });
      const data = await api.get<ClipsResponse>(`/api/clips?${params}`);
      setItems(data.items);
      setPagination(data.pagination);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [page, projectFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void api
      .get<{ items: Array<{ id: string; name: string }> }>('/api/projects?pageSize=100')
      .then((data) => setProjects(data.items))
      .catch(() => {});
  }, []);

  if (error) {
    return (
      <div className="mx-auto max-w-7xl">
        <ErrorState title={error.title} message={error.message} onRetry={() => void load()} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        title="Thumbnails"
        description="The cover frame for every clip. Pick a different moment and it is re-captured through the clip's own framing."
        actions={
          projects.length > 0 && (
            <Select
              value={projectFilter}
              onValueChange={(v) => {
                setProjectFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-56">
                <SelectValue placeholder="All projects" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All projects</SelectItem>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )
        }
      />

      {loading && items.length === 0 ? (
        <div className="grid gap-4 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {Array.from({ length: 12 }, (_, i) => (
            <Skeleton key={i} className="aspect-[9/16] rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={ImageIcon}
          title="No clips yet"
          description="Thumbnails appear here once a project has produced clips."
          action={
            <Button asChild variant="gradient">
              <Link href="/projects/new">
                <Plus className="size-4" />
                Create a project
              </Link>
            </Button>
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {items.map((clip, i) => (
              <div
                key={clip.id}
                // Staggered entrance; `backwards` keeps each card hidden until its turn.
                style={{ animationDelay: `${Math.min(i, 12) * 40}ms` }}
                className="group relative animate-fade-in overflow-hidden rounded-xl border border-border bg-card transition-all [animation-fill-mode:backwards] hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg hover:shadow-primary/10"
              >
                <div className="relative aspect-[9/16] overflow-hidden bg-muted">
                  <MediaImage
                    src={clip.thumbnailKey ? localFileUrl(clip.thumbnailKey) : null}
                    alt={clip.title}
                    loading="lazy"
                    className="size-full object-cover"
                    fallback={
                      <div className="grid size-full place-items-center">
                        <Clapperboard className="size-6 text-muted-foreground/40" />
                      </div>
                    }
                  />

                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />

                  {clip.score && (
                    <div className="absolute right-1.5 top-1.5">
                      <ScoreRing score={clip.score.total} size={30} strokeWidth={3} showLabel={false} />
                    </div>
                  )}

                  <span className="absolute bottom-1.5 left-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] tabular text-white backdrop-blur-sm">
                    {formatDuration(clip.durationSec)}
                  </span>

                  <div className="absolute inset-0 grid place-items-center bg-black/50 opacity-0 transition-opacity group-hover:opacity-100">
                    <Button size="sm" variant="secondary" onClick={() => setEditing(clip)}>
                      <Camera className="size-3.5" />
                      Change
                    </Button>
                  </div>
                </div>

                <div className="p-2.5">
                  <p className="line-clamp-2 text-xs font-medium leading-snug" title={clip.title}>
                    {clip.title}
                  </p>
                  <p className="mt-1 truncate text-[10px] text-muted-foreground">{clip.project.name}</p>
                </div>
              </div>
            ))}
          </div>

          {pagination && pagination.totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-border pt-4">
              <p className="text-sm text-muted-foreground">
                Page {pagination.page} of {pagination.totalPages} · {pagination.total} clips
              </p>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <Button variant="outline" size="sm" disabled={!pagination.hasMore || loading} onClick={() => setPage((p) => p + 1)}>
                  Next
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      <ThumbnailPicker
        clip={editing}
        onClose={() => setEditing(null)}
        onUpdated={(updated) => {
          setItems((prev) => prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)));
          setEditing(null);
        }}
      />
    </div>
  );
}

function ThumbnailPicker({
  clip,
  onClose,
  onUpdated,
}: {
  clip: ClipRow | null;
  onClose: () => void;
  onUpdated: (clip: ClipDto) => void;
}) {
  const [time, setTime] = useState(0);

  useEffect(() => {
    if (clip) setTime(clamp(clip.thumbnailTime - clip.start, 0, clip.durationSec));
  }, [clip]);

  const capture = useAsync(
    async () => {
      if (!clip) return null;
      return api.post<{ clip: ClipDto }>(
        `/api/clips/${clip.id}/thumbnail`,
        { time },
        { timeoutMs: 120_000 },
      );
    },
    {
      successMessage: 'Thumbnail updated.',
      onSuccess: (result) => {
        const updated = (result as { clip: ClipDto } | null)?.clip;
        if (updated) onUpdated(updated);
      },
    },
  );

  if (!clip) return null;

  return (
    <Dialog open onOpenChange={(open) => !open && !capture.pending && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Choose a thumbnail</DialogTitle>
          <DialogDescription>
            Scrub to the frame you want. It is captured through this clip&apos;s crop, so it matches the video.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="relative mx-auto aspect-[9/16] w-48 overflow-hidden rounded-lg border border-border bg-black">
            {/* Live scrub preview straight from the source, cropped by CSS. */}
            <video
              src={`/api/projects/${clip.projectId}/source#t=${clip.start + time}`}
              poster={clip.thumbnailKey ? localFileUrl(clip.thumbnailKey) : undefined}
              preload="metadata"
              muted
              playsInline
              className="size-full object-cover"
              ref={(node) => {
                if (node && Math.abs(node.currentTime - (clip.start + time)) > 0.15) {
                  node.currentTime = clip.start + time;
                }
              }}
            />
            {capture.pending && (
              <div className="absolute inset-0 grid place-items-center bg-black/60">
                <Loader2 className="size-6 animate-spin text-white" />
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Frame time</span>
              <span className="font-mono tabular">{formatTimecode(time, 2)}</span>
            </div>
            <Slider
              value={[time]}
              min={0}
              max={Math.max(0.1, clip.durationSec)}
              step={0.05}
              onValueChange={([v]) => setTime(v)}
              aria-label="Thumbnail time"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[0, 0.25, 0.5, 0.75].map((fraction) => (
              <Button
                key={fraction}
                variant="outline"
                size="sm"
                onClick={() => setTime(clip.durationSec * fraction)}
              >
                {fraction === 0 ? 'Start' : `${fraction * 100}%`}
              </Button>
            ))}
            <Badge variant="muted" className="ml-auto self-center">
              {clip.aspectRatio}
            </Badge>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={capture.pending}>
            Cancel
          </Button>
          <Button variant="gradient" loading={capture.pending} onClick={() => void capture.run()}>
            <RefreshCw className="size-4" />
            Capture frame
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
