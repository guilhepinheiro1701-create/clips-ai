'use client';

/**
 * Mark the webcam by hand: drag a box over the source frame.
 *
 * The pipeline finds the cam on its own in most gameplay recordings, but not
 * in all (a framed cam, a green screen, a face turned away). The box is kept
 * in source pixels, the space the split layout renders from.
 */
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { LayoutRect } from '@/lib/layout';

interface CamPickerProps {
  /** The source video (the browser proxy is fine: the box is proportional). */
  src: string;
  sourceWidth: number;
  sourceHeight: number;
  /** Source time to show, in seconds. */
  time: number;
  initial: LayoutRect | null;
  onConfirm: (cam: LayoutRect) => void;
  onCancel: () => void;
}

/** A box smaller than this share of the frame is a slip, not a cam. */
const MIN_SHARE = 0.04;

export function CamPicker({ src, sourceWidth: W, sourceHeight: H, time, initial, onConfirm, onCancel }: CamPickerProps) {
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  // Shares of the frame, 0-1, while picking.
  const [box, setBox] = useState(() => initial && { x: initial.x / W, y: initial.y / H, w: initial.w / W, h: initial.h / H });

  useEffect(() => {
    if (video.current) video.current.currentTime = Math.max(0, time);
  }, [time]);

  const point = (e: React.PointerEvent) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const done = () => { from.current = null; };
  const good = box !== null && box.w >= MIN_SHARE && box.h >= MIN_SHARE;

  return (
    <div className="space-y-4">
      <p className="text-[13px] leading-[18px] text-muted-foreground">Arraste um quadro em volta da webcam. Ela fica parada num painel e o jogo segue a ação no outro.</p>
      <div
        ref={stage} role="application" aria-label="Área da webcam"
        className="relative w-full cursor-crosshair touch-none select-none overflow-hidden rounded-xl bg-black" style={{ aspectRatio: `${W} / ${H}` }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); from.current = point(e); setBox({ ...from.current, w: 0, h: 0 }); }}
        onPointerMove={(e) => {
          const a = from.current;
          if (!a) return;
          const b = point(e);
          setBox({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
        }}
        onPointerUp={done} onPointerCancel={done}
      >
        <video ref={video} src={src} muted playsInline preload="auto" className="pointer-events-none size-full object-contain" />
        {box && <div className="pointer-events-none absolute rounded-md border-2 border-primary bg-primary/15 shadow-[0_0_0_9999px_rgba(0,0,0,0.5)]" style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} />}
      </div>
      <div className="flex gap-2">
        <Button className="flex-1" disabled={!good} onClick={() => box && onConfirm({ x: Math.round(box.x * W), y: Math.round(box.y * H), w: Math.round(box.w * W), h: Math.round(box.h * H) })}>Usar esta área</Button>
        <Button variant="secondary" onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  );
}
