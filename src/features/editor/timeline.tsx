'use client';

/**
 * The editor timeline.
 *
 * Shows the whole source video with the clip's trim range highlighted, plus a
 * caption track below. Both trim handles and caption blocks are draggable, with
 * pointer capture so a fast drag that leaves the element still tracks.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Scissors, ZoomIn, ZoomOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Hint } from '@/components/ui/tooltip';
import { clamp, cn, formatTimecode, round } from '@/lib/utils';
import type { CaptionCue } from '@/types';

export interface TimelineProps {
  sourceDuration: number;
  start: number;
  end: number;
  /** Clip-relative playhead. */
  currentTime: number;
  captions: CaptionCue[];
  selectedCueIndex: number | null;
  onTrim: (start: number, end: number) => void;
  onSeek: (clipTime: number) => void;
  onSelectCue: (index: number | null) => void;
  onMoveCue: (index: number, start: number, end: number) => void;
  onSplitAtPlayhead: () => void;
  minDuration?: number;
  /** Pauses cut out of the clip, in source seconds. Drawn hatched: they will not play. */
  removedRanges?: Array<{ start: number; end: number }>;
  /**
   * Where the clip may be trimmed to, when that is narrower than the source:
   * a stream clip stays inside the stretch of broadcast downloaded around it.
   */
  bounds?: { min: number; max: number } | null;
  /**
   * Show only this stretch of the source, labelled with a different clock —
   * for a stream clip, the part of the broadcast downloaded around it, in
   * broadcast time. `offset` is the label at `start`.
   */
  view?: { start: number; end: number; offset: number } | null;
  /** Formats the ruler and readout when `view` is set. */
  formatLabel?: (sec: number) => string;
}

type DragKind = 'start' | 'end' | 'playhead' | 'cue-move' | 'cue-start' | 'cue-end' | null;

export function Timeline({
  sourceDuration,
  start,
  end,
  currentTime,
  captions,
  selectedCueIndex,
  onTrim,
  onSeek,
  onSelectCue,
  onMoveCue,
  onSplitAtPlayhead,
  minDuration = 0.5,
  removedRanges = [],
  bounds = null,
  view = null,
  formatLabel,
}: TimelineProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [drag, setDrag] = useState<{ kind: DragKind; cueIndex?: number; grabOffset: number } | null>(null);

  const duration = Math.max(0.01, sourceDuration);
  // The visible window: the whole source, or the stretch `view` names.
  const v0 = view ? Math.max(0, view.start) : 0;
  const v1 = view ? Math.min(duration, view.end) : duration;
  const span = Math.max(0.01, v1 - v0);
  const lo = Math.max(v0, bounds ? bounds.min : 0);
  const hi = Math.min(v1, bounds ? bounds.max : duration);
  const clipDuration = Math.max(0.01, end - start);
  /** A source time as the user reads it: broadcast time for a stream clip. */
  const label = useCallback(
    (t: number, decimals: number) => (view && formatLabel ? formatLabel(view.offset + (t - v0)) : formatTimecode(t, decimals)),
    [view, formatLabel, v0],
  );

  /** Pixel x → time in source seconds. */
  const timeFromEvent = useCallback(
    (clientX: number): number => {
      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0) return 0;
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      return v0 + ratio * span;
    },
    [v0, span],
  );

  const pct = useCallback((time: number) => `${clamp(((time - v0) / span) * 100, 0, 100)}%`, [v0, span]);
  /** A length on the track, as a width. */
  const width = useCallback((sec: number) => `${clamp((sec / span) * 100, 0, 100)}%`, [span]);

  // Global listeners while dragging: the pointer routinely leaves the track.
  useEffect(() => {
    if (!drag) return;

    const onMove = (event: PointerEvent) => {
      const time = timeFromEvent(event.clientX);

      switch (drag.kind) {
        case 'start':
          onTrim(round(clamp(time, lo, end - minDuration), 3), end);
          break;
        case 'end':
          onTrim(start, round(clamp(time, start + minDuration, hi), 3));
          break;
        case 'playhead':
          onSeek(round(clamp(time - start, 0, clipDuration), 3));
          break;
        case 'cue-move': {
          const index = drag.cueIndex!;
          const cue = captions[index];
          if (!cue) break;
          const length = cue.end - cue.start;
          // Cue times are clip-relative; the drag is in source time.
          const nextStart = clamp(time - start - drag.grabOffset, 0, clipDuration - length);
          onMoveCue(index, round(nextStart, 3), round(nextStart + length, 3));
          break;
        }
        case 'cue-start': {
          const index = drag.cueIndex!;
          const cue = captions[index];
          if (!cue) break;
          const nextStart = clamp(time - start, 0, cue.end - 0.1);
          onMoveCue(index, round(nextStart, 3), cue.end);
          break;
        }
        case 'cue-end': {
          const index = drag.cueIndex!;
          const cue = captions[index];
          if (!cue) break;
          const nextEnd = clamp(time - start, cue.start + 0.1, clipDuration);
          onMoveCue(index, cue.start, round(nextEnd, 3));
          break;
        }
        default:
          break;
      }
    };

    const onUp = () => setDrag(null);

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [drag, timeFromEvent, onTrim, onSeek, onMoveCue, start, end, lo, hi, clipDuration, captions, minDuration]);

  const ticks = buildTicks(span, zoom).map((t) => v0 + t);

  /** Arrow keys on a trim handle: a tenth of a second, a second with Shift. */
  const nudge = (side: 'start' | 'end', event: React.KeyboardEvent) => {
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    const by = step * (event.shiftKey ? 1 : 0.1);
    if (side === 'start') onTrim(round(clamp(start + by, lo, end - minDuration), 3), end);
    else onTrim(start, round(clamp(end + by, start + minDuration, hi), 3));
  };

  const zoomBy = (factor: number) => setZoom((z) => clamp(z * factor, 1, 12));
  const over = (from: number, to: number) => ({ left: pct(from), width: width(to - from) });

  return (
    <div className="space-y-2">
      <div className="flex min-h-9 items-center gap-1">
        <p className="mr-auto flex min-w-0 items-baseline gap-2.5 truncate tabular-nums">
          <span className="text-[15px] font-semibold">{clipDuration.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s</span>
          <span className="truncate text-[13px] text-muted-foreground">{label(start, 1)} – {label(end, 1)}</span>
        </p>
        <Hint label="Dividir a fala neste ponto (S)"><Button variant="ghost" size="sm" onClick={onSplitAtPlayhead}><Scissors /> Dividir</Button></Hint>
        <Button variant="ghost" size="icon-sm" onClick={() => zoomBy(1 / 1.5)} disabled={zoom <= 1} aria-label="Ver mais do vídeo"><ZoomOut /></Button>
        <Button variant="ghost" size="icon-sm" onClick={() => zoomBy(1.5)} disabled={zoom >= 12} aria-label="Ver mais de perto"><ZoomIn /></Button>
      </div>

      {/* Scrolls sideways when zoomed. The handles stick out a little, hence the inset. */}
      <div className="no-scrollbar -mx-2 overflow-x-auto px-2">
        <div style={{ width: `${zoom * 100}%`, minWidth: '100%' }}>
          <div className="relative h-5 select-none">
            {ticks.map((t, i) => (
              // The first starts at the edge rather than centred on it, so it is not cut in half.
              <span key={t} className={cn('absolute top-0 whitespace-nowrap text-[11px] leading-4 tabular-nums text-foreground/45', i > 0 && (t > v1 - span * 0.03 ? '-translate-x-full' : '-translate-x-1/2'))} style={{ left: pct(t) }}>{label(t, 0)}</span>
            ))}
          </div>

          <div
            ref={trackRef}
            className="relative h-12 cursor-pointer touch-none rounded-lg bg-foreground/[0.07]"
            onPointerDown={(event) => {
              if (event.target !== event.currentTarget) return;
              onSeek(clamp(timeFromEvent(event.clientX) - start, 0, clipDuration));
              setDrag({ kind: 'playhead', grabOffset: 0 });
            }}
          >
            {/* Other parts of the stream: the clip cannot be trimmed into them. */}
            {bounds && lo > v0 && <div title="Outra parte da live" className={cn(HATCH, 'rounded-l-lg')} style={over(v0, lo)} />}
            {bounds && hi < v1 && <div title="Outra parte da live" className={cn(HATCH, 'rounded-r-lg')} style={over(hi, v1)} />}

            <div className="pointer-events-none absolute inset-y-0 rounded-lg bg-primary/30 shadow-[inset_0_0_0_1.5px_oklch(0.74_0.15_var(--hue))]" style={over(start, end)} />
            {removedRanges.filter((r) => r.end > start && r.start < end).map((r) => (
              <div key={`${r.start}-${r.end}`} title={`Pausa cortada, ${(r.end - r.start).toFixed(1)} s`} className={cn(HATCH, 'bg-black/45')} style={over(Math.max(r.start, start), Math.min(r.end, end))} />
            ))}

            <TrimHandle side="start" left={pct(start)} active={drag?.kind === 'start'} onPointerDown={() => setDrag({ kind: 'start', grabOffset: 0 })} onKeyDown={(e) => nudge('start', e)} value={start} valueText={label(start, 1)} />
            <TrimHandle side="end" left={pct(end)} active={drag?.kind === 'end'} onPointerDown={() => setDrag({ kind: 'end', grabOffset: 0 })} onKeyDown={(e) => nudge('end', e)} value={end} valueText={label(end, 1)} />
            <div className="pointer-events-none absolute -inset-y-1 z-30 w-0.5 -translate-x-1/2 rounded-full bg-white shadow-[0_0_8px_rgb(0_0_0/0.6)]" style={{ left: pct(start + currentTime) }} />
          </div>

          {captions.length > 0 && <div className="relative mt-1.5 h-9 touch-none">
            {captions.map((cue, index) => {
              const cueStart = start + cue.start;
              const selected = selectedCueIndex === index;
              const grab = (kind: DragKind, grabOffset: (x: number) => number = () => 0) => (event: React.PointerEvent) => {
                event.stopPropagation();
                onSelectCue(index);
                setDrag({ kind, cueIndex: index, grabOffset: grabOffset(event.clientX) });
              };
              return (
                <div
                  key={`${index}-${cue.start}`} role="button" tabIndex={0} aria-label={`Fala: ${cue.text}`} aria-pressed={selected}
                  onPointerDown={grab('cue-move', (x) => timeFromEvent(x) - cueStart)}
                  onKeyDown={(event) => { if (event.key === 'Enter') onSelectCue(index); }}
                  className={cn(
                    'absolute inset-y-0 flex cursor-grab items-center overflow-hidden rounded-md px-1 text-[11px] active:cursor-grabbing',
                    selected ? 'z-10 bg-primary text-primary-foreground' : 'bg-foreground/[0.1] text-foreground/70 shadow-[inset_-1px_0_0_rgb(0_0_0/0.4)] hover:bg-foreground/[0.16]',
                  )}
                  style={{ left: pct(cueStart), width: `max(${width(cue.end - cue.start)}, 14px)` }}
                >
                  <span onPointerDown={grab('cue-start')} className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize hover:bg-white/30" aria-hidden />
                  <span className="truncate px-1">{cue.text}</span>
                  <span onPointerDown={grab('cue-end')} className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize hover:bg-white/30" aria-hidden />
                </div>
              );
            })}
          </div>}
        </div>
      </div>
    </div>
  );
}

/** What will not play, or cannot be reached. */
const HATCH = 'pointer-events-none absolute inset-y-0 bg-[repeating-linear-gradient(135deg,rgb(255_255_255/0.16)_0_2px,transparent_2px_7px)]';

function TrimHandle({ side, left, active, onPointerDown, onKeyDown, value, valueText }: {
  side: 'start' | 'end'; left: string; active: boolean; onPointerDown: () => void; onKeyDown: (event: React.KeyboardEvent) => void; value: number; valueText: string;
}) {
  return (
    <div
      role="slider" tabIndex={0} aria-label={`${side === 'start' ? 'Começo' : 'Fim'} do clipe. As setas movem 0,1 s; com Shift, 1 s`} aria-valuenow={round(value, 1)} aria-valuetext={valueText}
      onKeyDown={onKeyDown} onPointerDown={(event) => { event.stopPropagation(); onPointerDown(); }}
      // Wider to touch than it looks.
      className="group absolute -inset-y-1 z-20 flex w-6 -translate-x-1/2 cursor-ew-resize touch-none items-stretch justify-center rounded-full"
      style={{ left }}
    >
      <span className={cn('grid w-3.5 place-items-center rounded-full bg-white shadow-md transition-transform group-hover:scale-110', active && 'scale-110')} aria-hidden><span className="h-4 w-0.5 rounded-full bg-black/35" /></span>
    </div>
  );
}

/** Ruler marks at a human-friendly interval for the current zoom. */
function buildTicks(duration: number, zoom: number): number[] {
  const target = 6 * zoom;
  const raw = duration / target;
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800];
  const step = steps.find((s) => s >= raw) ?? 3600;

  const ticks: number[] = [];
  for (let t = 0; t <= duration; t += step) ticks.push(t);
  return ticks;
}
