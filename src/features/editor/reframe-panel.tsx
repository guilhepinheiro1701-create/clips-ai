'use client';

/**
 * Framing controls.
 *
 * Auto-detect re-runs subject tracking over the clip's current range (which
 * matters after a trim). Manual mode lets the user drag the crop window on a
 * miniature of the source frame — dragging writes a single static keyframe.
 */
import { useCallback, useRef, useState } from 'react';
import { Crosshair, Move, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Hint } from '@/components/ui/tooltip';
import { useAsync } from '@/hooks/use-async';
import { api } from '@/lib/client/api';
import { cropSizeFor, manualPlan, windowAt } from '@/video/reframe';
import type { LayoutRect } from '@/lib/layout';
import { ASPECT_RATIOS, type AspectRatio, type ReframePlan } from '@/types';
import { clamp, cn } from '@/lib/utils';

const STRATEGY_LABEL: Record<ReframePlan['strategy'], string> = {
  'face-tracking': 'Tracking the subject',
  'speaker-tracking': 'Tracking the speaker',
  motion: 'Following motion',
  center: 'Static centred crop',
  manual: 'Manually positioned',
};

export function ReframePanel({
  clipId,
  aspectRatio,
  zoom,
  autoZoomPlanned = false,
  autoZoomOn = true,
  onAutoZoom,
  sfxOn = true,
  onSfx,
  reframe,
  sourceWidth,
  sourceHeight,
  currentTime,
  onAspectRatio,
  onZoom,
  onReframe,
  facecam = null,
}: {
  clipId: string;
  aspectRatio: AspectRatio;
  zoom: number;
  /** The pipeline planned punch-in zooms for this clip. */
  autoZoomPlanned?: boolean;
  autoZoomOn?: boolean;
  onAutoZoom?: (on: boolean) => void;
  sfxOn?: boolean;
  onSfx?: (on: boolean) => void;
  reframe: ReframePlan | null;
  sourceWidth: number;
  sourceHeight: number;
  /** Absolute source time, for showing the crop at the playhead. */
  currentTime: number;
  onAspectRatio: (ratio: AspectRatio) => void;
  onZoom: (zoom: number) => void;
  onReframe: (plan: ReframePlan | null) => void;
  /** The gameplay layout's webcam: the auto crop follows what is outside it. */
  facecam?: LayoutRect | null;
}) {
  const [dragging, setDragging] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);

  const autoDetect = useAsync(
    async () => {
      const data = await api.post<{ clip: { reframe: ReframePlan | null }; detections: number }>(
        `/api/clips/${clipId}/reframe`,
        { mode: 'auto', aspectRatio, facecam },
        { timeoutMs: 5 * 60_000 },
      );
      onReframe(data.clip.reframe);
      return data;
    },
    {
      onSuccess: (result) => {
        const { detections } = result as { detections: number };
        toast.success('Framing updated', {
          description:
            detections > 0
              ? `Tracked the subject across ${detections} sampled frames.`
              : 'No subject was detected, so a centred crop was used.',
        });
      },
    },
  );

  const hasSource = sourceWidth > 0 && sourceHeight > 0;
  const crop = hasSource ? cropSizeFor(sourceWidth, sourceHeight, aspectRatio) : null;
  const currentWindow = reframe ? windowAt(reframe, currentTime) : null;

  /** Convert a pointer position over the stage into a normalised centre. */
  const setManualCenter = useCallback(
    (clientX: number, clientY: number) => {
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect || !hasSource) return;
      const x = clamp((clientX - rect.left) / rect.width, 0, 1);
      const y = clamp((clientY - rect.top) / rect.height, 0, 1);
      onReframe(manualPlan(sourceWidth, sourceHeight, aspectRatio, x, y));
    },
    [hasSource, sourceWidth, sourceHeight, aspectRatio, onReframe],
  );

  return (
    <div className="space-y-6">
      {/* Aspect ratio */}
      <section className="space-y-2">
        <Label>Aspect ratio</Label>
        <div className="grid grid-cols-3 gap-2">
          {ASPECT_RATIOS.map((ratio) => (
            <button
              key={ratio}
              type="button"
              onClick={() => onAspectRatio(ratio)}
              className={cn(
                'flex flex-col items-center gap-1.5 rounded-lg border p-2.5 transition-all',
                aspectRatio === ratio
                  ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                  : 'border-border hover:border-primary/40 hover:bg-accent/40',
              )}
            >
              <span
                className={cn(
                  'block rounded-sm border-[1.5px]',
                  aspectRatio === ratio ? 'border-primary' : 'border-muted-foreground',
                )}
                style={{
                  width: ratio === '9:16' ? 14 : ratio === '1:1' ? 20 : 26,
                  height: ratio === '9:16' ? 24 : ratio === '1:1' ? 20 : 15,
                }}
                aria-hidden
              />
              <span className="text-[11px] font-medium">{ratio}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Auto */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>Framing</Label>
          {reframe && (
            <Badge variant={reframe.strategy === 'center' ? 'muted' : 'success'}>
              {STRATEGY_LABEL[reframe.strategy]}
            </Badge>
          )}
        </div>

        <Button
          variant="outline"
          size="sm"
          className="w-full"
          loading={autoDetect.pending}
          onClick={() => void autoDetect.run()}
        >
          <Sparkles className="size-3.5" />
          Auto-detect subject
        </Button>

        {reframe && reframe.keyframes.length > 1 && (
          <p className="text-xs text-muted-foreground">
            {reframe.keyframes.length} keyframes — the crop moves with the subject through the clip.
          </p>
        )}
      </section>

      {/* Manual positioning */}
      {hasSource && crop && (
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <Label>Position manually</Label>
            <Hint label="Click or drag to place the crop window">
              <Move className="size-3.5 text-muted-foreground" />
            </Hint>
          </div>

          <div
            ref={stageRef}
            role="application"
            aria-label="Crop position"
            onPointerDown={(event) => {
              (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
              setDragging(true);
              setManualCenter(event.clientX, event.clientY);
            }}
            onPointerMove={(event) => {
              if (dragging) setManualCenter(event.clientX, event.clientY);
            }}
            onPointerUp={() => setDragging(false)}
            onPointerCancel={() => setDragging(false)}
            className="relative cursor-crosshair overflow-hidden rounded-lg border border-border bg-muted"
            style={{ aspectRatio: `${sourceWidth} / ${sourceHeight}` }}
          >
            <div className="absolute inset-0 bg-grid opacity-30" aria-hidden />

            {currentWindow && (
              <div
                className="absolute border-2 border-primary bg-primary/10 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
                style={{
                  left: `${(currentWindow.x / sourceWidth) * 100}%`,
                  top: `${(currentWindow.y / sourceHeight) * 100}%`,
                  width: `${(currentWindow.w / sourceWidth) * 100}%`,
                  height: `${(currentWindow.h / sourceHeight) * 100}%`,
                }}
              >
                <Crosshair className="absolute left-1/2 top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 text-primary" />
              </div>
            )}
          </div>

          <p className="text-[11px] text-muted-foreground">
            Crop window: {crop.width} × {crop.height} of {sourceWidth} × {sourceHeight}.
            {reframe?.strategy !== 'manual' && ' Dragging switches to a fixed frame.'}
          </p>
        </section>
      )}

      {/* Auto zoom */}
      {onAutoZoom && (
        <div className="flex items-center justify-between rounded-lg border border-border p-3">
          <div className="pr-4">
            <Label htmlFor="auto-zoom" className="cursor-pointer">
              Auto zoom
            </Label>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {!autoZoomPlanned
                ? 'No punch-ins were planned for this clip.'
                : autoZoomOn
                  ? 'Punches in on the loud moments, as the preview shows.'
                  : 'Off: the clip keeps a steady frame. The plan is kept, to switch back on.'}
            </p>
          </div>
          <Switch id="auto-zoom" checked={autoZoomPlanned && autoZoomOn} disabled={!autoZoomPlanned} onCheckedChange={onAutoZoom} />
        </div>
      )}

      {/* Sound effects */}
      {onSfx && (
        <div className="flex items-center justify-between rounded-lg border border-border p-3">
          <div className="pr-4">
            <Label htmlFor="sfx" className="cursor-pointer">
              Sound effects
            </Label>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {sfxOn
                ? 'A whoosh on each zoom and a soft pop on highlighted words, under the voice.'
                : 'Off: only the voice and any music.'}
            </p>
          </div>
          <Switch id="sfx" checked={sfxOn} onCheckedChange={onSfx} />
        </div>
      )}

      {/* Zoom */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>Zoom</Label>
          <span className="text-xs font-medium tabular">{zoom.toFixed(2)}×</span>
        </div>
        <Slider value={[zoom]} min={1} max={2.5} step={0.05} onValueChange={([v]) => onZoom(v)} aria-label="Zoom" />
        <p className="text-[11px] text-muted-foreground">
          Punches in on the crop window. 1× fills the frame with no extra magnification.
        </p>
      </section>
    </div>
  );
}
