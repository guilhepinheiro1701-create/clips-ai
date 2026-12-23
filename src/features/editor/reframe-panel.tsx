'use client';

/**
 * Framing: the shape of the clip, what the crop follows, and how close it is.
 *
 * Auto runs subject tracking over the clip's present range, which matters
 * after a trim. Dragging on the miniature of the source writes one fixed frame.
 */
import { useCallback, useRef, useState } from 'react';
import { Crosshair, WandSparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Panel, Status } from '@/components/glass';
import { Slide, Tile, Toggle } from '@/components/glass/controls';
import { Button } from '@/components/ui/button';
import { useAsync } from '@/hooks/use-async';
import { api } from '@/lib/client/api';
import type { LayoutRect } from '@/lib/layout';
import { clamp } from '@/lib/utils';
import { ASPECT_RATIOS, type AspectRatio, type ReframePlan } from '@/types';
import { cropSizeFor, manualPlan, windowAt } from '@/video/reframe';

const FOLLOWS: Record<ReframePlan['strategy'], string> = {
  'face-tracking': 'Seguindo a pessoa', 'speaker-tracking': 'Seguindo quem fala', motion: 'Seguindo o movimento', center: 'Parado no centro', manual: 'Posição sua',
};
const SHAPE: Record<AspectRatio, [number, number]> = { '9:16': [16, 28], '1:1': [24, 24], '16:9': [32, 18] };

export function ReframePanel({
  clipId, aspectRatio, zoom, autoZoomPlanned = false, autoZoomOn = true, onAutoZoom, sfxOn = true, onSfx, reframe, sourceWidth, sourceHeight, currentTime, onAspectRatio, onZoom, onReframe, facecam = null,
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
  const stage = useRef<HTMLDivElement>(null);

  const detect = useAsync(async () => {
    const data = await api.post<{ clip: { reframe: ReframePlan | null }; detections: number }>(`/api/clips/${clipId}/reframe`, { mode: 'auto', aspectRatio, facecam }, { timeoutMs: 5 * 60_000 });
    onReframe(data.clip.reframe);
    return data;
  }, {
    onSuccess: (r) => {
      const { detections } = r as { detections: number };
      toast.success('Enquadramento atualizado', { description: detections > 0 ? 'Agora ele segue quem aparece.' : 'Ninguém foi achado, então ficou no centro.' });
    },
  });

  const known = sourceWidth > 0 && sourceHeight > 0;
  const crop = known ? cropSizeFor(sourceWidth, sourceHeight, aspectRatio) : null;
  const now = reframe ? windowAt(reframe, currentTime) : null;
  const place = useCallback((clientX: number, clientY: number) => {
    const r = stage.current?.getBoundingClientRect();
    if (r && known) onReframe(manualPlan(sourceWidth, sourceHeight, aspectRatio, clamp((clientX - r.left) / r.width, 0, 1), clamp((clientY - r.top) / r.height, 0, 1)));
  }, [known, sourceWidth, sourceHeight, aspectRatio, onReframe]);
  const drop = () => setDragging(false);

  return (
    <div className="space-y-6">
      <Panel title="Formato" bare className="grid grid-cols-3 gap-2.5">
        {ASPECT_RATIOS.map((r) => (
          <Tile key={r} on={aspectRatio === r} label={r} onClick={() => onAspectRatio(r)}>
            <span className="grid h-8 place-items-center" aria-hidden><span className="block rounded-[5px] border-2 border-current" style={{ width: SHAPE[r]?.[0], height: SHAPE[r]?.[1] }} /></span>
          </Tile>
        ))}
      </Panel>

      <Panel title="Enquadramento" trailing={reframe && <Status tone={reframe.strategy === 'center' ? 'quiet' : 'good'}>{FOLLOWS[reframe.strategy]}</Status>} className="space-y-4">
        <Button variant="secondary" className="w-full" loading={detect.pending} onClick={() => void detect.run()}>{!detect.pending && <WandSparkles />} {detect.pending ? 'Procurando…' : 'Achar quem aparece'}</Button>
        {known && crop && (
          <>
            <div
              ref={stage} role="application" aria-label="Posição do corte" className="relative cursor-crosshair touch-none overflow-hidden rounded-xl bg-foreground/[0.08]" style={{ aspectRatio: `${sourceWidth} / ${sourceHeight}` }}
              onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); place(e.clientX, e.clientY); }}
              onPointerMove={(e) => dragging && place(e.clientX, e.clientY)} onPointerUp={drop} onPointerCancel={drop}
            >
              {now && (
                <div
                  className="absolute rounded-md border-2 border-primary bg-primary/20 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
                  style={{ left: `${(now.x / sourceWidth) * 100}%`, top: `${(now.y / sourceHeight) * 100}%`, width: `${(now.w / sourceWidth) * 100}%`, height: `${(now.h / sourceHeight) * 100}%` }}
                >
                  <Crosshair className="absolute left-1/2 top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 text-tint" />
                </div>
              )}
            </div>
            <p className="text-[13px] leading-[18px] text-muted-foreground">{reframe?.strategy === 'manual' ? 'Arraste o quadro para mudar de lugar.' : 'Arraste o quadro para deixar parado onde você quiser.'}</p>
          </>
        )}
        <Slide label="Aproximar" value={zoom} min={1} max={2.5} step={0.05} format={(v) => `${v.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}×`} onChange={onZoom} />
      </Panel>

      {(onAutoZoom || onSfx) && (
        <Panel title="Automático" className="px-5 py-2.5">
          {onAutoZoom && <Toggle title="Zoom nos momentos fortes" detail={autoZoomPlanned ? undefined : 'Este clipe não tem nenhum planejado.'} checked={autoZoomPlanned && autoZoomOn} disabled={!autoZoomPlanned} onChange={onAutoZoom} />}
          {onSfx && <Toggle title="Efeitos sonoros" detail="Um som leve em cada zoom e palavra destacada." checked={sfxOn} onChange={onSfx} />}
        </Panel>
      )}
    </div>
  );
}
