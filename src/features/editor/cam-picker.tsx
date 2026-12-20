'use client';

/**
 * Mark the webcam overlay by hand: drag a box over the source frame.
 *
 * The pipeline finds the cam on its own in most gameplay recordings, but not
 * all of them (a cam with a frame or a green screen, a face turned away). The
 * box is kept in source pixels, the same space the split layout renders from.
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

/** A box smaller than this share of the frame is a mis-click, not a cam. */
const MIN_SHARE = 0.04;

export function CamPicker({ src, sourceWidth, sourceHeight, time, initial, onConfirm, onCancel }: CamPickerProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  // Normalised 0-1 box while picking.
  const [box, setBox] = useState(() =>
    initial
      ? { x: initial.x / sourceWidth, y: initial.y / sourceHeight, w: initial.w / sourceWidth, h: initial.h / sourceHeight }
      : null,
  );
  const drag = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (video) video.currentTime = Math.max(0, time);
  }, [time]);

  const point = (e: React.PointerEvent) => {
    const rect = stageRef.current!.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = point(e);
    setBox({ ...drag.current, w: 0, h: 0 });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const p = point(e);
    const from = drag.current;
    setBox({ x: Math.min(from.x, p.x), y: Math.min(from.y, p.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) });
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  const valid = box !== null && box.w >= MIN_SHARE && box.h >= MIN_SHARE;

  return (
    <div className="space-y-2">
      <p className="text-xs leading-relaxed text-muted-foreground">
        Drag a box around the webcam. It stays fixed in the top panel; the game below follows the action.
      </p>
      <div
        ref={stageRef}
        className="relative w-full cursor-crosshair touch-none select-none overflow-hidden rounded-md border border-border bg-black"
        style={{ aspectRatio: `${sourceWidth} / ${sourceHeight}` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        role="application"
        aria-label="Webcam area"
      >
        <video ref={videoRef} src={src} muted playsInline preload="auto" className="pointer-events-none h-full w-full object-contain" />
        {box && (
          <div
            className="pointer-events-none absolute border-2 border-primary bg-primary/15 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
            style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
          />
        )}
      </div>
      <div className="flex gap-2">
        <Button
          size="sm"
          className="flex-1"
          disabled={!valid}
          onClick={() =>
            box &&
            onConfirm({
              x: Math.round(box.x * sourceWidth),
              y: Math.round(box.y * sourceHeight),
              w: Math.round(box.w * sourceWidth),
              h: Math.round(box.h * sourceHeight),
            })
          }
        >
          Use this area
        </Button>
        <Button size="sm" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
