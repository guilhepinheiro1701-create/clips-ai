'use client';

import Link from 'next/link';
import { BorderBeam } from '@/components/magicui/border-beam';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { SCORE_FACTORS, STREAM_SCORE_FACTORS, factorLabel } from '@/types';
import { useState } from 'react';
import {
  Copy,
  Download,
  ExternalLink,
  Film,
  Loader2,
  MoreVertical,
  Pencil,
  Play,
  Sparkles,
  Star,
  Trash2,
  FileArchive,
  FileCode2,
  Captions,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { PremiereButton } from '@/components/common/premiere-button';
import { Progress } from '@/components/ui/progress';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { ClipStatusBadge } from './status-badge';
import { ScoreRing } from './score-ring';
import { api } from '@/lib/client/api';
import { downloadUrl, localFileUrl } from '@/lib/client/media';
import { useAsync } from '@/hooks/use-async';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { MediaImage } from '@/components/common/media-image';
import { cn, formatDuration } from '@/lib/utils';
import type { ClipDto } from '@/services/clips';
import { MomentKindBadge } from './moment-guide';
import { PLAYBOOK, isMomentKind } from '@/ai/moment-kinds';

export function ClipCard({
  clip,
  onChanged,
  onDeleted,
  streamAt,
}: {
  clip: ClipDto;
  onChanged: () => void;
  onDeleted: (id: string) => void;
  /** For a clip cut from a stream VOD: its number on the timeline and where it is in the broadcast. */
  streamAt?: { index: number; time: string; href: string };
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);

  const render = useAsync(
    async () => api.post<{ renderJobId: string; created: boolean }>(`/api/clips/${clip.id}/render`, {}),
    {
      onSuccess: (result) => {
        const { created } = result as { created: boolean };
        toast.success(created ? 'Render queued' : 'Already rendering', {
          description: created
            ? 'Track it on this card — it will be ready to export when it finishes.'
            : 'This clip is already in the render queue.',
        });
        onChanged();
      },
    },
  );

  const exportClip = useAsync(
    async () => {
      const result = await api.post<{ export: { id: string } }>('/api/exports', { clipId: clip.id });
      const download = await api.post<{ url: string; filename: string }>(
        `/api/exports/${result.export.id}/download`,
      );
      downloadUrl(download.url, download.filename);
      return download;
    },
    { successMessage: 'Download started.' },
  );

  const duplicate = useAsync(async () => api.post(`/api/clips/${clip.id}/duplicate`), {
    successMessage: 'Clip duplicated.',
    onSuccess: onChanged,
  });

  const [favorite, setFavorite] = useState(clip.favorite);
  const toggleFavorite = useAsync(
    async () => {
      const next = !favorite;
      setFavorite(next);
      await api.patch(`/api/clips/${clip.id}`, { favorite: next });
      return next;
    },
    {
      successMessage: (next) => (next ? 'Added to Favoritos.' : 'Removed from Favoritos.'),
      onSuccess: onChanged,
      onError: () => setFavorite(clip.favorite),
    },
  );

  const remove = useAsync(async () => api.delete(`/api/clips/${clip.id}`), {
    successMessage: 'Clip deleted.',
    onSuccess: () => {
      setConfirmDelete(false);
      onDeleted(clip.id);
    },
  });

  const isRendering = clip.status === 'RENDERING';
  const isRendered = clip.status === 'RENDERED' && clip.render?.status === 'COMPLETED';
  const thumbnail = clip.thumbnailKey ? localFileUrl(clip.thumbnailKey) : null;
  const aspectClass =
    clip.aspectRatio === '16:9' ? 'aspect-video' : clip.aspectRatio === '1:1' ? 'aspect-square' : 'aspect-[9/16]';

  return (
    <>
      <article className="group relative flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card card-hover">
        <button
          type="button"
          onClick={() => void toggleFavorite.run()}
          disabled={toggleFavorite.pending}
          aria-pressed={favorite}
          aria-label={favorite ? 'Remove from Favoritos' : 'Add to Favoritos'}
          title={favorite ? 'Remove from Favoritos' : 'Add to Favoritos'}
          className={cn(
            'absolute right-2.5 top-14 z-10 grid size-8 place-items-center rounded-full bg-black/50 text-white backdrop-blur transition-opacity hover:bg-black/70 focus-visible:opacity-100',
            favorite ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
          )}
        >
          <Star className={cn('size-4', favorite && 'fill-amber-400 text-amber-400')} />
        </button>
        {isRendering && <BorderBeam size={80} duration={4} colorFrom="hsl(var(--foreground))" colorTo="hsl(var(--muted-foreground) / 0.4)" />}
        <Link
          href={`/clips/${clip.id}`}
          className="relative block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          aria-label={`Edit clip: ${clip.title}`}
        >
          <div className={cn('relative overflow-hidden bg-muted', aspectClass)}>
            <MediaImage
              src={thumbnail}
              loading="lazy"
              className="size-full object-cover transition-[opacity,transform] duration-500 group-hover:scale-[1.04]"
              fallback={
                <div className="grid size-full place-items-center bg-gradient-to-br from-muted to-background">
                  <Film className="size-7 text-muted-foreground/40" />
                </div>
              }
            />

            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-black/30" />

            <div className="absolute left-2 top-2">
              <ClipStatusBadge status={clip.status} />
            </div>

            {clip.score && (
              <div className="absolute right-2 top-2">
                <ScoreBreakdownCard score={clip.score}>
                  <span className="block rounded-full bg-black/50 p-0.5 backdrop-blur-sm">
                    <ScoreRing score={clip.score.total} size={36} strokeWidth={3} />
                  </span>
                </ScoreBreakdownCard>
              </div>
            )}

            <span className="absolute bottom-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] font-medium tabular text-white backdrop-blur-sm">
              {formatDuration(clip.durationSec)}
            </span>

            <div className="pointer-events-none absolute inset-0 grid place-items-center opacity-0 transition-opacity group-hover:opacity-100">
              <span className="grid size-10 place-items-center rounded-full bg-white/95 shadow-lg">
                <Play className="size-4 translate-x-px fill-black text-black" />
              </span>
            </div>
          </div>
        </Link>

        <div className="flex flex-1 flex-col gap-2 p-3">
          <MomentKindBadge kind={clip.momentKind} />
          <h3 className="line-clamp-2 text-sm font-medium leading-snug" title={clip.title}>
            {clip.title}
          </h3>

          {streamAt && (
            <a
              href={streamAt.href}
              target="_blank"
              rel="noreferrer"
              className="inline-flex w-fit items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
              title="Open the VOD at this moment"
            >
              <span className="rounded bg-muted px-1 font-semibold tabular-nums text-foreground">{streamAt.index}</span>
              On stream at <span className="tabular-nums">{streamAt.time}</span>
              <ExternalLink className="size-3" />
            </a>
          )}

          {clip.score && clip.score.highlights.length > 0 && (
            <p className="line-clamp-1 text-[11px] text-muted-foreground">
              {/* The kind is already on the badge above. */}
              {clip.score.highlights
                .filter((h) => !isMomentKind(clip.momentKind) || h !== PLAYBOOK[clip.momentKind].label)
                .slice(0, 2)
                .join(' · ')}
            </p>
          )}

          {isRendering && clip.render && (
            <div className="space-y-1">
              <Progress value={clip.render.progress} className="h-1" indeterminate={clip.render.progress === 0} />
              <p className="text-[11px] text-muted-foreground">
                Rendering… <AnimatedNumber value={Math.round(clip.render.progress)} suffix="%" />
              </p>
            </div>
          )}

          {clip.errorMessage && (
            <p className="line-clamp-2 text-[11px] leading-relaxed text-destructive">{clip.errorMessage}</p>
          )}

          <div className="mt-auto space-y-1.5 pt-1">
            <div className="flex items-center gap-1.5">
            {isRendered ? (
              <Button
                size="sm"
                variant="secondary"
                className="flex-1"
                loading={exportClip.pending}
                onClick={() => void exportClip.run()}
              >
                <Download className="size-3.5" />
                Export
              </Button>
            ) : (
              <Button
                size="sm"
                variant={isRendering ? 'secondary' : 'default'}
                className="flex-1"
                loading={render.pending}
                disabled={isRendering}
                onClick={() => void render.run()}
              >
                {isRendering ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                {isRendering ? 'Rendering' : 'Render'}
              </Button>
            )}

            <Button asChild size="icon-sm" variant="outline">
              <Link href={`/clips/${clip.id}`} aria-label="Edit clip">
                <Pencil className="size-3.5" />
              </Link>
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-sm" variant="outline" aria-label="More actions">
                  <MoreVertical className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <Link href={`/clips/${clip.id}`}>
                    <Pencil />
                    Edit clip
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void duplicate.run()}>
                  <Copy />
                  Duplicate
                </DropdownMenuItem>
                {isRendered && (
                  <DropdownMenuItem onSelect={() => void exportClip.run()}>
                    <Download />
                    Export MP4
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem asChild>
                  <a href={`/api/clips/${clip.id}/timeline?format=package`} download>
                    <FileArchive />
                    Premiere / Resolve package (ZIP)
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href={`/api/clips/${clip.id}/timeline?format=xml`} download>
                    <FileCode2 />
                    Timeline only (XML)
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href={`/api/clips/${clip.id}/timeline?format=srt`} download>
                    <Captions />
                    Captions for that timeline (SRT)
                  </a>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  destructive
                  onSelect={(e) => {
                    e.preventDefault();
                    setConfirmDelete(true);
                  }}
                >
                  <Trash2 />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
            <PremiereButton clipId={clip.id} className="w-full" label="Edit in Premiere Pro" onImported={onChanged} />
          </div>
        </div>
      </article>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this clip?"
        description={`"${clip.title}" and any render of it will be removed. The source video is untouched.`}
        confirmLabel="Delete clip"
        destructive
        loading={remove.pending}
        onConfirm={() => void remove.run()}
      />
    </>
  );
}

/**
 * Why a clip scored what it did: the strongest factors as bars, and the
 * highlights the scorer wrote. On hover or keyboard focus; a tap on a phone
 * opens the editor, which has the full breakdown.
 */
function ScoreBreakdownCard({
  score,
  children,
}: {
  score: NonNullable<ClipDto['score']>;
  children: React.ReactNode;
}) {
  // Stream clips carry chat and voice factors as well; they count when present.
  const keys: string[] = [
    ...STREAM_SCORE_FACTORS.filter((f) => typeof (score.factors as Record<string, number> | undefined)?.[f] === 'number'),
    ...SCORE_FACTORS,
  ];
  const top = keys
    .map((f) => ({ factor: f, value: (score.factors as Record<string, number> | undefined)?.[f] ?? 0 }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);
  return (
    <HoverCard openDelay={150} closeDelay={80}>
      <HoverCardTrigger asChild>
        <span tabIndex={0} className="block rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Score ${Math.round(score.total)}`}>
          {children}
        </span>
      </HoverCardTrigger>
      <HoverCardContent align="end" className="w-64">
        <div className="flex items-baseline justify-between">
          <p className="text-sm font-semibold">Score <AnimatedNumber value={Math.round(score.total)} countUp /></p>
          <p className="text-xs text-muted-foreground">of 99</p>
        </div>
        <ul className="mt-3 space-y-2">
          {top.map(({ factor, value }) => (
            <li key={factor} className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-muted-foreground">{factorLabel(factor)}</span>
                <span className="font-medium tabular-nums">{Math.round(value * 100)}</span>
              </div>
              <Progress value={value * 100} className="h-1" />
            </li>
          ))}
        </ul>
        {score.highlights.length > 0 && (
          <p className="mt-3 border-t border-border pt-2 text-xs leading-relaxed text-muted-foreground">
            {score.highlights.join(' · ')}
          </p>
        )}
      </HoverCardContent>
    </HoverCard>
  );
}
