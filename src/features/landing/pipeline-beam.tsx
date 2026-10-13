'use client';

/**
 * The product in one picture: sources flow into ClipForge, clips flow out in
 * every shape the platforms want. The beams are Magic UI's; the orb in the
 * middle is SmoothUI's.
 */
import { forwardRef, useRef, type ReactNode } from 'react';
import { FileVideo, Link2, Mic, RectangleHorizontal, RectangleVertical, Square } from 'lucide-react';
import { AnimatedBeam } from '@/components/magicui/animated-beam';
import SiriOrb from '@/components/smoothui/siri-orb';
import { cn } from '@/lib/utils';

const Node = forwardRef<HTMLDivElement, { children: ReactNode; label: string; className?: string }>(
  ({ children, label, className }, ref) => (
    <div className="z-10 flex flex-col items-center gap-2">
      <div
        ref={ref}
        className={cn(
          'grid size-12 place-items-center rounded-2xl border border-border bg-background shadow-[0_0_24px_-12px_hsl(var(--primary)/0.6)] sm:size-14',
          className,
        )}
      >
        {children}
      </div>
      <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
    </div>
  ),
);
Node.displayName = 'Node';

export function PipelineBeam({ className }: { className?: string }) {
  const container = useRef<HTMLDivElement>(null);
  const upload = useRef<HTMLDivElement>(null);
  const link = useRef<HTMLDivElement>(null);
  const podcast = useRef<HTMLDivElement>(null);
  const hub = useRef<HTMLDivElement>(null);
  const vertical = useRef<HTMLDivElement>(null);
  const square = useRef<HTMLDivElement>(null);
  const wide = useRef<HTMLDivElement>(null);

  const beam = { containerRef: container, gradientStartColor: 'hsl(var(--foreground))', gradientStopColor: 'hsl(var(--muted-foreground))' };

  return (
    <div ref={container} className={cn('relative flex w-full items-center justify-between px-2 py-6 sm:px-10', className)}>
      <div className="flex flex-col gap-8">
        <Node ref={upload} label="Upload"><FileVideo className="size-5" /></Node>
        <Node ref={link} label="YouTube link"><Link2 className="size-5" /></Node>
        <Node ref={podcast} label="Podcast"><Mic className="size-5" /></Node>
      </div>

      <div className="z-10 flex flex-col items-center gap-2">
        <div ref={hub} className="grid size-24 place-items-center rounded-full border border-primary/30 bg-background p-1.5 shadow-[0_0_60px_-10px_hsl(var(--primary)/0.7)] sm:size-28">
          <SiriOrb size="84px" />
        </div>
        <span className="text-xs font-semibold">ClipForge</span>
      </div>

      <div className="flex flex-col gap-8">
        <Node ref={vertical} label="9:16"><RectangleVertical className="size-5" /></Node>
        <Node ref={square} label="1:1"><Square className="size-5" /></Node>
        <Node ref={wide} label="16:9"><RectangleHorizontal className="size-5" /></Node>
      </div>

      <AnimatedBeam {...beam} fromRef={upload} toRef={hub} curvature={-40} />
      <AnimatedBeam {...beam} fromRef={link} toRef={hub} delay={0.4} />
      <AnimatedBeam {...beam} fromRef={podcast} toRef={hub} curvature={40} delay={0.8} />
      <AnimatedBeam {...beam} fromRef={hub} toRef={vertical} curvature={-40} delay={1.2} />
      <AnimatedBeam {...beam} fromRef={hub} toRef={square} delay={1.6} />
      <AnimatedBeam {...beam} fromRef={hub} toRef={wide} curvature={40} delay={2} />
    </div>
  );
}
