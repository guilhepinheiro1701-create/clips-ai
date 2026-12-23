'use client';

/**
 * Full frame, or the gameplay layout: webcam fixed on top, game below.
 *
 * The webcam region is the one the pipeline found, or one marked by hand
 * (CamPicker) when it found none or the wrong one. The game panel follows the
 * crop plan, which is re-planned around the cam when the cam changes.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { CamPicker } from './cam-picker';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  DEFAULT_CAM_SHARE,
  DEFAULT_REACT_SHARE,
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
  /** The source video, to mark the webcam on. */
  source: { url: string; width: number; height: number } | null;
  /** Source time shown while marking, in seconds. */
  time: number;
  onChange: (layout: ClipLayout, tag?: string) => void;
  /** A webcam area was marked by hand: switch to the gameplay layout around it. */
  onCamPicked: (cam: LayoutRect) => void;
}

export function LayoutPanel({ aspectRatio, layout, facecam, source, time, onChange, onCamPicked }: LayoutPanelProps) {
  const [picking, setPicking] = useState(false);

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

  const canPick = Boolean(source && source.width > 0 && source.height > 0);
  if (picking && source && canPick) {
    return (
      <section className="space-y-3 border-t border-border pt-4">
        <Label>Webcam area</Label>
        <CamPicker
          src={source.url}
          sourceWidth={source.width}
          sourceHeight={source.height}
          time={time}
          initial={layout.kind === 'split' ? layout.cam : facecam}
          onConfirm={(cam) => {
            setPicking(false);
            onCamPicked(cam);
          }}
          onCancel={() => setPicking(false)}
        />
      </section>
    );
  }

  const split = layout.kind === 'split' ? layout : null;
  const react = layout.kind === 'react' ? layout : null;
  const cam = split?.cam ?? facecam;
  const toSplit = (patch: Partial<Extract<ClipLayout, { kind: 'split' }>> = {}): ClipLayout => ({
    kind: 'split',
    cam: cam!,
    camShare: split?.camShare ?? DEFAULT_CAM_SHARE,
    camPosition: split?.camPosition ?? 'top',
    ...patch,
  });

  return (
    <section className="space-y-3 border-t border-border pt-4">
      <Label>Layout</Label>
      <div className="grid grid-cols-3 gap-2">
        <LayoutOption
          label="Full frame"
          active={!split && !react}
          onClick={() => onChange(FULL_LAYOUT)}
          diagram={<div className="h-full w-full rounded-sm bg-muted-foreground/30" />}
        />
        <LayoutOption
          label="Gameplay"
          active={Boolean(split)}
          onClick={() => (cam ? onChange(toSplit()) : setPicking(true))}
          diagram={
            <div className="flex h-full w-full flex-col gap-0.5">
              <div className="h-[36%] rounded-sm bg-primary/50" />
              <div className="flex-1 rounded-sm bg-muted-foreground/30" />
            </div>
          }
        />
        <LayoutOption
          label="Speaker + footage"
          active={Boolean(react)}
          onClick={() => react || onChange({ kind: 'react', share: DEFAULT_REACT_SHARE, position: 'top' })}
          diagram={
            <div className="flex h-full w-full flex-col gap-0.5">
              <div className="h-[43%] rounded-sm bg-muted-foreground/30" />
              <div className="flex-1 rounded-sm bg-primary/50" />
            </div>
          }
        />
      </div>

      {react && (
        <div className="space-y-2">
          <p className="text-xs leading-relaxed text-muted-foreground">
            Whoever talks fills one panel; the other shows the footage added under Layers.
          </p>
          <ToggleGroup
            type="single"
            variant="outline"
            value={react.position}
            onValueChange={(v) => v && onChange({ ...react, position: v as 'top' | 'bottom' })}
            className="w-full"
            aria-label="Speaker position"
          >
            {(['top', 'bottom'] as const).map((pos) => (
              <ToggleGroupItem key={pos} value={pos} className="flex-1 text-xs">
                Speaker {pos === 'top' ? 'on top' : 'at the bottom'}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Label htmlFor="react-share" className="text-sm">Speaker size</Label>
          <Slider
            id="react-share"
            min={0.25}
            max={0.75}
            step={0.01}
            value={[react.share]}
            onValueChange={([share]) => onChange({ ...react, share }, 'react-share')}
          />
        </div>
      )}

      {!cam && !react && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          No webcam was found automatically. Pick Gameplay to mark it yourself.
        </p>
      )}

      {split && (
        <div className="space-y-3">
          {canPick && (
            <Button size="sm" variant="outline" className="w-full" onClick={() => setPicking(true)}>
              Change webcam area
            </Button>
          )}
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
