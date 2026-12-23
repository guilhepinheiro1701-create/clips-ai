'use client';

/** A clip in a grid: its picture first, what it is, and the next thing to do with it. */
import { inPortuguese } from '@/lib/errors-pt';
import Link from 'next/link';
import { useState } from 'react';
import { Captions, Copy, Download, ExternalLink, FileArchive, FileCode2, MoreHorizontal, Pencil, Send, Sparkles, Star, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { PremiereButton } from '@/components/common/premiere-button';
import { Poster, Ring } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { Progress } from '@/components/ui/progress';
import { useAsync } from '@/hooks/use-async';
import { api } from '@/lib/client/api';
import { downloadUrl, localFileUrl } from '@/lib/client/media';
import { cn, formatDuration } from '@/lib/utils';
import { factorWord, highlightWord, kindLabel } from '@/lib/words';
import type { ClipDto } from '@/services/clips';
import { SCORE_FACTORS, STREAM_SCORE_FACTORS } from '@/types';
import { ScoreRing } from './score-ring';

export function ClipCard({
  clip,
  onChanged,
  onDeleted,
  streamAt,
}: {
  clip: ClipDto;
  onChanged: () => void;
  onDeleted: (id: string) => void;
  /** For a clip cut from a stream: its number on the timeline and where it is in the broadcast. */
  streamAt?: { index: number; time: string; href: string };
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const render = useAsync(async () => api.post<{ renderJobId: string; created: boolean }>(`/api/clips/${clip.id}/render`, {}), {
    onSuccess: (result) => {
      toast.success((result as { created: boolean }).created ? 'Na fila para renderizar' : 'Este clipe já está na fila');
      onChanged();
    },
  });
  const exportClip = useAsync(
    async () => {
      const made = await api.post<{ export: { id: string } }>('/api/exports', { clipId: clip.id });
      const file = await api.post<{ url: string; filename: string }>(`/api/exports/${made.export.id}/download`);
      downloadUrl(file.url, file.filename);
    },
    { successMessage: 'Baixando' },
  );
  const duplicate = useAsync(async () => api.post(`/api/clips/${clip.id}/duplicate`), { successMessage: 'Clipe duplicado', onSuccess: onChanged });
  const [favorite, setFavorite] = useState(clip.favorite);
  const toggleFavorite = useAsync(
    async () => {
      const next = !favorite;
      setFavorite(next);
      await api.patch(`/api/clips/${clip.id}`, { favorite: next });
      return next;
    },
    { successMessage: (next) => (next ? 'Nos favoritos' : 'Fora dos favoritos'), onSuccess: onChanged, onError: () => setFavorite(clip.favorite) },
  );
  const remove = useAsync(async () => api.delete(`/api/clips/${clip.id}`), {
    successMessage: 'Clipe apagado',
    onSuccess: () => {
      setConfirmDelete(false);
      onDeleted(clip.id);
    },
  });

  const rendering = clip.status === 'RENDERING';
  const rendered = clip.status === 'RENDERED' && clip.render?.status === 'COMPLETED';
  const shape = clip.aspectRatio === '16:9' ? 'aspect-video' : clip.aspectRatio === '1:1' ? 'aspect-square' : 'aspect-[9/16]';
  const kind = clip.momentKind ? kindLabel(clip.momentKind) : null;
  const why = clip.score?.highlights.map(highlightWord).filter((h) => h !== kind).slice(0, 2).join(' · ');

  return (
    <>
      <article className="glass relative flex h-full flex-col p-2">
        <Link href={`/clips/${clip.id}`} className="press block rounded-xl" aria-label={`Editar ${clip.title}`}>
          <Poster src={clip.thumbnailKey ? localFileUrl(clip.thumbnailKey) : null} className={cn('w-full rounded-xl', shape)}>
            <span className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/60 to-transparent" />
            <span className="absolute bottom-2 left-2 flex items-center gap-1.5">
              {kind && <span className="rounded-full bg-black/55 px-2.5 py-0.5 text-[12px] font-medium text-white backdrop-blur-md">{kind}</span>}
            </span>
            <span className="absolute bottom-2 right-2 rounded-full bg-black/55 px-2.5 py-0.5 text-[12px] font-medium tabular-nums text-white backdrop-blur-md">{formatDuration(clip.durationSec)}</span>
            {rendering && clip.render && (
              <span className="absolute inset-0 grid place-items-center bg-black/55 backdrop-blur-sm"><Ring value={clip.render.progress / 100} size={72} width={6}>{Math.round(clip.render.progress)}%</Ring></span>
            )}
          </Poster>
        </Link>
        <button
          type="button" onClick={() => void toggleFavorite.run()} disabled={toggleFavorite.pending} aria-pressed={favorite}
          aria-label={favorite ? 'Tirar dos favoritos' : 'Pôr nos favoritos'}
          className="press absolute left-4 top-4 grid size-9 place-items-center rounded-full bg-black/50 text-white backdrop-blur-md hover:bg-black/70"
        >
          <Star className={cn('size-[18px]', favorite && 'fill-[oklch(0.84_0.14_85)] text-[oklch(0.84_0.14_85)]')} />
        </button>
        {clip.score && (
          <div className="absolute right-4 top-4">
            <ScoreWhy score={clip.score}><span className="block rounded-full bg-black/55 p-0.5 backdrop-blur-md"><ScoreRing score={clip.score.total} size={38} strokeWidth={3} /></span></ScoreWhy>
          </div>
        )}

        <div className="flex flex-1 flex-col px-2 pb-1.5 pt-3">
          <h3 className="line-clamp-2 text-[15px] font-medium leading-5" title={clip.title}>{clip.title}</h3>
          {streamAt && (
            <a href={streamAt.href} target="_blank" rel="noreferrer" className="mt-1 inline-flex w-fit items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground">
              Nº {streamAt.index}, aos <span className="tabular-nums">{streamAt.time}</span> da live <ExternalLink className="size-3" />
            </a>
          )}
          {why && !clip.errorMessage && <p className="mt-0.5 line-clamp-1 text-[13px] leading-[18px] text-foreground/55">{why}</p>}
          {clip.errorMessage && <p className="mt-1 line-clamp-2 text-[13px] leading-[18px] text-destructive">{inPortuguese(clip.errorMessage)}</p>}

          <div className="mt-auto flex items-center gap-1.5 pt-3">
            {rendered ? (
              <Button size="sm" className="min-w-0 flex-1" loading={exportClip.pending} onClick={() => void exportClip.run()}>{!exportClip.pending && <Download />} Baixar</Button>
            ) : (
              <Button size="sm" variant={rendering ? 'secondary' : 'default'} className="min-w-0 flex-1 px-3" loading={render.pending} disabled={rendering} onClick={() => void render.run()}>
                {!render.pending && !rendering && <Sparkles />} {rendering ? 'Renderizando' : 'Renderizar'}
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button size="icon-sm" variant="secondary" aria-label="Mais ações"><MoreHorizontal /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild><Link href={`/clips/${clip.id}`}><Pencil /> Editar</Link></DropdownMenuItem>
                {rendered && <DropdownMenuItem asChild><Link href={`/post?clip=${clip.id}`}><Send /> Postar</Link></DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => void duplicate.run()}><Copy /> Duplicar</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild><a href={`/api/clips/${clip.id}/timeline?format=package`} download><FileArchive /> Pacote Premiere / Resolve (ZIP)</a></DropdownMenuItem>
                <DropdownMenuItem asChild><a href={`/api/clips/${clip.id}/timeline?format=xml`} download><FileCode2 /> Só a linha do tempo (XML)</a></DropdownMenuItem>
                <DropdownMenuItem asChild><a href={`/api/clips/${clip.id}/timeline?format=srt`} download><Captions /> Legendas (SRT)</a></DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem destructive onSelect={() => setConfirmDelete(true)}><Trash2 /> Apagar</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <PremiereButton clipId={clip.id} className="mt-1.5" onImported={onChanged} />
        </div>
      </article>
      <ConfirmDialog
        open={confirmDelete} onOpenChange={setConfirmDelete} title="Apagar este clipe?" description={`“${clip.title}” e os renders dele somem. O vídeo original fica.`}
        confirmLabel="Apagar clipe" destructive loading={remove.pending} onConfirm={() => void remove.run()}
      />
    </>
  );
}

/** Why a clip scored what it did: the strongest factors, on hover or keyboard focus. The editor has them all. */
function ScoreWhy({ score, children }: { score: NonNullable<ClipDto['score']>; children: React.ReactNode }) {
  const factors = score.factors as Record<string, number> | undefined;
  // Stream clips carry chat and voice factors as well; they count when present.
  const keys: string[] = [...STREAM_SCORE_FACTORS.filter((f) => typeof factors?.[f] === 'number'), ...SCORE_FACTORS];
  const top = keys.map((factor) => ({ factor, value: factors?.[factor] ?? 0 })).sort((a, b) => b.value - a.value).slice(0, 5);
  return (
    <HoverCard openDelay={150} closeDelay={80}>
      <HoverCardTrigger asChild><span tabIndex={0} className="block rounded-full" aria-label={`Score ${Math.round(score.total)}`}>{children}</span></HoverCardTrigger>
      <HoverCardContent align="end" className="w-64">
        <p className="text-[17px] font-semibold">Score {Math.round(score.total)}</p>
        <ul className="mt-3 space-y-2.5">
          {top.map(({ factor, value }) => (
            <li key={factor} className="space-y-1.5">
              <div className="flex justify-between text-[13px]"><span className="text-muted-foreground">{factorWord(factor)}</span><span className="font-medium tabular-nums">{Math.round(value * 100)}</span></div>
              <Progress value={value * 100} className="h-1" />
            </li>
          ))}
        </ul>
        {score.highlights.length > 0 && <p className="mt-3 text-[13px] leading-[18px] text-muted-foreground">{score.highlights.map(highlightWord).join(' · ')}</p>}
      </HoverCardContent>
    </HoverCard>
  );
}
