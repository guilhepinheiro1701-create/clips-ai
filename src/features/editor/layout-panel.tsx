'use client';

/**
 * Full frame, or webcam and game stacked.
 *
 * Only offered where it can work: a split needs a webcam region, which the
 * pipeline finds in gameplay recordings, and a vertical canvas to stack into.
 */
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  DEFAULT_CAM_SHARE,
  FULL_LAYOUT,
  layoutSupported,
  type ClipLayout,
  type LayoutRect,
} from '@/lib/layout';
import type { AspectRatio } from '@/types';
import { cn } from '@/lib/utils';

interface LayoutPanelProps {
  aspectRatio: AspectRatio;
  layout: ClipLayout;
  facecam: LayoutRect | null;
  onChange: (layout: ClipLayout, tag?: string) => void;
}

export function LayoutPanel({ aspectRatio, layout, facecam, onChange }: LayoutPanelProps) {
  if (!facecam) {
    return (
      <section className="space-y-1.5 border-t border-border pt-4">
        <Label>Layout</Label>
        <p className="text-xs leading-relaxed text-muted-foreground">
          No webcam overlay was found in this video. When a gameplay recording has one, clips can put the
          player&apos;s face in its own panel above the game.
        </p>
      </section>
    );
  }

  if (!layoutSupported(aspectRatio)) {
    return (
      <section className="space-y-1.5 border-t border-border pt-4">
        <Label>Layout</Label>
        <p className="text-xs leading-relaxed text-muted-foreground">
          The facecam split is for 9:16. At {aspectRatio} the clip uses the full frame.
        </p>
      </section>
    );
  }

  const split = layout.kind === 'split' ? layout : null;
  const toSplit = (patch: Partial<Extract<ClipLayout, { kind: 'split' }>> = {}): ClipLayout => ({
    kind: 'split',
    cam: facecam,
    camShare: split?.camShare ?? DEFAULT_CAM_SHARE,
    camPosition: split?.camPosition ?? 'top',
    ...patch,
  });

  return (
    <section className="space-y-3 border-t border-border pt-4">
      <Label>Layout</Label>
      <div className="grid grid-cols-2 gap-2">
        <LayoutOption
          label="Full frame"
          active={!split}
          onClick={() => onChange(FULL_LAYOUT)}
          diagram={<div className="h-full w-full rounded-sm bg-muted-foreground/30" />}
        />
        <LayoutOption
          label="Facecam + game"
          active={Boolean(split)}
          onClick={() => onChange(toSplit())}
          diagram={
            <div className="flex h-full w-full flex-col gap-0.5">
              <div className="h-[36%] rounded-sm bg-primary/50" />
              <div className="flex-1 rounded-sm bg-muted-foreground/30" />
            </div>
          }
        />
      </div>

      {split && (
        <div className="space-y-3">
          <ToggleGroup
            type="single"
            variant="outline"
            value={split.camPosition}
            onValueChange={(v) => v && onChange(toSplit({ camPosition: v as 'top' | 'bottom' }))}
            className="w-full"
            aria-label="Webcam position"
          >
            {(['top', 'bottom'] as const).map((pos) => (
              <ToggleGroupItem
                key={pos}
                value={pos}
                className="flex-1 text-xs data-[state=on]:border-primary data-[state=on]:bg-primary/10 data-[state=on]:text-primary"
              >
                Cam {pos === 'top' ? 'on top' : 'at the bottom'}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="cam-share" className="text-sm">
                Cam size
              </Label>
              <span className="text-xs tabular-nums text-muted-foreground">
                {Math.round(split.camShare * 100)}%
              </span>
            </div>
            <Slider
              id="cam-share"
              min={0.2}
              max={0.55}
              step={0.01}
              value={[split.camShare]}
              onValueChange={([v]) => onChange(toSplit({ camShare: v }), 'cam-share')}
            />
          </div>
        </div>
      )}
    </section>
  );
}

function LayoutOption(props: { label: string; active: boolean; onClick: () => void; diagram: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={props.active}
      onClick={props.onClick}
      className={cn(
        'flex flex-col items-center gap-2 rounded-lg border p-2.5 text-xs transition-colors',
        props.active ? 'border-primary bg-primary/5 font-medium' : 'border-border hover:border-primary/40',
      )}
    >
      <span className="block h-14 w-8 rounded border border-border bg-background p-0.5">{props.diagram}</span>
      {props.label}
    </button>
  );
}
