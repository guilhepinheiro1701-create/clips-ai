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

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="font-mono tabular">
            {label(start, 1)} → {label(end, 1)}
          </span>
          <span className="rounded bg-muted px-1.5 py-0.5 font-medium tabular text-foreground">
            {clipDuration.toFixed(1)}s
          </span>
        </div>

        <div className="flex items-center gap-1">
          <Hint label="Split the caption at the playhead (S)">
            <Button variant="outline" size="sm" onClick={onSplitAtPlayhead}>
              <Scissors className="size-3.5" />
              Split
            </Button>
          </Hint>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setZoom((z) => clamp(z / 1.5, 1, 12))}
            disabled={zoom <= 1}
            aria-label="Zoom out"
          >
            <ZoomOut className="size-3.5" />
          </Button>
          <span className="w-10 text-center text-xs tabular text-muted-foreground">{zoom.toFixed(1)}×</span>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setZoom((z) => clamp(z * 1.5, 1, 12))}
            disabled={zoom >= 12}
            aria-label="Zoom in"
          >
            <ZoomIn className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Horizontal scroll keeps the timeline usable on a phone. */}
      <div className="overflow-x-auto pb-2">
        <div style={{ width: `${zoom * 100}%`, minWidth: '100%' }}>
          {/* Ruler */}
          <div className="relative h-5 select-none border-b border-border">
            {ticks.map((t, i) => (
              <span
                key={t}
                // The first label starts at the edge rather than centring on it, so it is not cut in half.
                className={cn('absolute top-0 font-mono text-[10px] tabular text-muted-foreground', i === 0 ? '' : '-translate-x-1/2')}
                style={{ left: pct(t) }}
              >
                {label(t, 0)}
              </span>
            ))}
          </div>

          {/* Source track with the trim window */}
          <div
            ref={trackRef}
            className="relative mt-1 h-14 cursor-pointer rounded-md bg-muted/60"
            onPointerDown={(event) => {
              if (event.target !== event.currentTarget) return;
              const time = timeFromEvent(event.clientX);
              onSeek(clamp(time - start, 0, clipDuration));
              setDrag({ kind: 'playhead', grabOffset: 0 });
            }}
          >
            {/* Dimmed regions outside the clip */}
            <div
              className="pointer-events-none absolute inset-y-0 left-0 rounded-l-md bg-background/70"
              style={{ width: width(Math.max(0, start - v0)) }}
            />
            <div
              className="pointer-events-none absolute inset-y-0 right-0 rounded-r-md bg-background/70"
              style={{ left: pct(end) }}
            />

            {/* Other parts of the stream: the clip cannot be trimmed into them. */}
            {bounds && lo > v0 && (
              <div
                title="Another part of the stream"
                className="pointer-events-none absolute inset-y-0 left-0 bg-[repeating-linear-gradient(135deg,hsl(var(--muted-foreground)/0.25)_0_2px,transparent_2px_8px)]"
                style={{ width: width(lo - v0) }}
              />
            )}
            {bounds && hi < v1 && (
              <div
                title="Another part of the stream"
                className="pointer-events-none absolute inset-y-0 right-0 bg-[repeating-linear-gradient(135deg,hsl(var(--muted-foreground)/0.25)_0_2px,transparent_2px_8px)]"
                style={{ left: pct(hi) }}
              />
            )}

            {/* Selected range */}
            <div
              className="absolute inset-y-0 border-y-2 border-primary/60 bg-primary/15"
              style={{ left: pct(start), width: width(end - start) }}
            />

            {removedRanges
              .filter((r) => r.end > start && r.start < end)
              .map((r) => (
                <div
                  key={`${r.start}-${r.end}`}
                  title={`Pause removed (${(r.end - r.start).toFixed(1)}s)`}
                  className="pointer-events-none absolute inset-y-0 bg-[repeating-linear-gradient(135deg,hsl(var(--destructive)/0.45)_0_3px,transparent_3px_7px)]"
                  style={{ left: pct(Math.max(r.start, start)), width: width(Math.min(r.end, end) - Math.max(r.start, start)) }}
                />
              ))}

            <TrimHandle
              side="start"
              left={pct(start)}
              active={drag?.kind === 'start'}
              onPointerDown={() => setDrag({ kind: 'start', grabOffset: 0 })}
              onKeyDown={(e) => nudge('start', e)}
              valueText={label(start, 1)}
            />
            <TrimHandle
              side="end"
              left={pct(end)}
              active={drag?.kind === 'end'}
              onPointerDown={() => setDrag({ kind: 'end', grabOffset: 0 })}
              onKeyDown={(e) => nudge('end', e)}
              valueText={label(end, 1)}
            />

            {/* Playhead */}
            <div
              className="pointer-events-none absolute inset-y-0 z-10 w-px bg-white shadow-[0_0_6px_rgba(255,255,255,0.8)]"
              style={{ left: pct(start + currentTime) }}
            >
              <span className="absolute -top-1 left-1/2 size-2 -translate-x-1/2 rotate-45 bg-white" />
            </div>
          </div>

          {/* Caption track */}
          <div className="relative mt-2 h-9 rounded-md bg-muted/40">
            {captions.map((cue, index) => {
              const cueStart = start + cue.start;
              const cueEnd = start + cue.end;
              const selected = selectedCueIndex === index;

              return (
                <div
                  key={`${index}-${cue.start}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`Caption: ${cue.text}`}
                  aria-pressed={selected}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    onSelectCue(index);
                    setDrag({
                      kind: 'cue-move',
                      cueIndex: index,
                      grabOffset: timeFromEvent(event.clientX) - cueStart,
                    });
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') onSelectCue(index);
                  }}
                  className={cn(
                    'group absolute inset-y-1 flex cursor-grab items-center overflow-hidden rounded border px-1.5 text-[10px] transition-colors active:cursor-grabbing',
                    selected
                      ? 'z-10 border-primary bg-primary/25 text-foreground ring-1 ring-primary'
                      : 'border-border bg-card text-muted-foreground hover:border-primary/50 hover:bg-accent',
                  )}
                  style={{ left: pct(cueStart), width: `max(${width(cueEnd - cueStart)}, 14px)` }}
                >
                  <span
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      onSelectCue(index);
                      setDrag({ kind: 'cue-start', cueIndex: index, grabOffset: 0 });
                    }}
                    className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize bg-primary/0 transition-colors group-hover:bg-primary/50"
                    aria-hidden
                  />
                  <span className="truncate px-1">{cue.text}</span>
                  <span
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      onSelectCue(index);
                      setDrag({ kind: 'cue-end', cueIndex: index, grabOffset: 0 });
                    }}
                    className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize bg-primary/0 transition-colors group-hover:bg-primary/50"
                    aria-hidden
                  />
                </div>
              );
            })}

            <div
              className="pointer-events-none absolute inset-y-0 z-20 w-px bg-white/80"
              style={{ left: pct(start + currentTime) }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function TrimHandle({
  side,
  left,
  active,
  onPointerDown,
  onKeyDown,
  valueText,
}: {
  side: 'start' | 'end';
  left: string;
  active: boolean;
  onPointerDown: () => void;
  onKeyDown: (event: React.KeyboardEvent) => void;
  valueText: string;
}) {
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={`Clip ${side} — arrow keys move it by 0.1 s, with Shift by 1 s`}
      aria-valuenow={0}
      aria-valuetext={valueText}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        event.stopPropagation();
        onPointerDown();
      }}
      className={cn(
        'absolute inset-y-0 z-20 flex w-3 -translate-x-1/2 cursor-ew-resize items-center justify-center rounded transition-colors',
        active ? 'bg-primary' : 'bg-primary/70 hover:bg-primary',
      )}
      style={{ left }}
    >
      <span className="h-5 w-px bg-primary-foreground/80" aria-hidden />
    </div>
  );
}

/** Ruler marks at a human-friendly interval for the current zoom. */
function buildTicks(duration: number, zoom: number): number[] {
  const target = 8 * zoom;
  const raw = duration / target;
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800];
  const step = steps.find((s) => s >= raw) ?? 3600;

  const ticks: number[] = [];
  for (let t = 0; t <= duration; t += step) ticks.push(t);
  return ticks;
}
