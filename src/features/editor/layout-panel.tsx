'use client';

/**
 * How the frame is divided: whole, the webcam over the game, or whoever talks
 * over footage. The webcam is the one the pipeline found or one marked by hand
 * (CamPicker); the game panel is re-planned around it when it changes.
 */
import { useState } from 'react';
import { Scan } from 'lucide-react';
import { Panel, Segments } from '@/components/glass';
import { Slide, Tile } from '@/components/glass/controls';
import { Button } from '@/components/ui/button';
import { DEFAULT_CAM_SHARE, DEFAULT_REACT_SHARE, FULL_LAYOUT, layoutSupported, type ClipLayout, type LayoutRect } from '@/lib/layout';
import type { AspectRatio } from '@/types';
import { CamPicker } from './cam-picker';

interface LayoutPanelProps {
  aspectRatio: AspectRatio;
  layout: ClipLayout;
  facecam: LayoutRect | null;
  /** The source video, to mark the webcam on. */
  source: { url: string; width: number; height: number } | null;
  /** Source time shown while marking, in seconds. */
  time: number;
  onChange: (layout: ClipLayout, tag?: string) => void;
  /** A webcam was marked by hand: switch to the gameplay layout around it. */
  onCamPicked: (cam: LayoutRect) => void;
}

const share = (v: number) => `${Math.round(v * 100)}%`;
const Sketch = ({ top }: { top?: number }) => (
  <span className="flex h-14 w-8 flex-col gap-0.5" aria-hidden>
    {top && <span className="rounded-[5px] bg-primary/70" style={{ height: `${top}%` }} />}
    <span className="flex-1 rounded-[5px] bg-foreground/25" />
  </span>
);

export function LayoutPanel({ aspectRatio, layout, facecam, source, time, onChange, onCamPicked }: LayoutPanelProps) {
  const [picking, setPicking] = useState(false);
  if (!layoutSupported(aspectRatio)) return <Panel title="Divisão da tela"><p className="text-[13px] leading-[18px] text-muted-foreground">Dividir a tela é só para 9:16. Em {aspectRatio}, o clipe usa o quadro inteiro.</p></Panel>;

  const canPick = Boolean(source && source.width > 0 && source.height > 0);
  const split = layout.kind === 'split' ? layout : null;
  const react = layout.kind === 'react' ? layout : null;
  const cam = split?.cam ?? facecam;
  if (picking && source && canPick) {
    return (
      <Panel title="Área da webcam">
        <CamPicker src={source.url} sourceWidth={source.width} sourceHeight={source.height} time={time} initial={cam} onConfirm={(c) => { setPicking(false); onCamPicked(c); }} onCancel={() => setPicking(false)} />
      </Panel>
    );
  }
  const toSplit = (patch: Partial<Extract<ClipLayout, { kind: 'split' }>> = {}): ClipLayout => ({
    kind: 'split', cam: cam!, camShare: split?.camShare ?? DEFAULT_CAM_SHARE, camPosition: split?.camPosition ?? 'top', ...patch,
  });

  return (
    <Panel title="Divisão da tela" className="space-y-5">
      <div className="grid grid-cols-3 gap-2">
        <Tile on={!split && !react} label="Inteira" onClick={() => onChange(FULL_LAYOUT)}><Sketch /></Tile>
        <Tile on={Boolean(split)} label="Cam e jogo" onClick={() => (cam ? onChange(toSplit()) : setPicking(true))}><Sketch top={36} /></Tile>
        <Tile on={Boolean(react)} label="Fala e lances" onClick={() => react || onChange({ kind: 'react', share: DEFAULT_REACT_SHARE, position: 'top' })}><Sketch top={43} /></Tile>
      </div>
      {react && (
        <>
          <p className="text-[13px] leading-[18px] text-muted-foreground">Quem fala ocupa um painel. O outro mostra os lances que você põe em Camadas.</p>
          <Segments small label="Lugar da fala" className="sm:w-full [&>button]:flex-1" value={react.position} onChange={(position) => onChange({ ...react, position })} options={[{ value: 'top', label: 'Fala em cima' }, { value: 'bottom', label: 'Fala embaixo' }]} />
          <Slide label="Tamanho da fala" value={react.share} min={0.25} max={0.75} step={0.01} format={share} onChange={(v) => onChange({ ...react, share: v }, 'react-share')} />
        </>
      )}
      {!cam && !react && <p className="text-[13px] leading-[18px] text-muted-foreground">Nenhuma webcam foi achada. Escolha “Cam e jogo” para marcar você mesmo.</p>}
      {split && (
        <>
          <Segments small label="Lugar da webcam" className="sm:w-full [&>button]:flex-1" value={split.camPosition} onChange={(camPosition) => onChange(toSplit({ camPosition }))} options={[{ value: 'top', label: 'Cam em cima' }, { value: 'bottom', label: 'Cam embaixo' }]} />
          <Slide label="Tamanho da webcam" value={split.camShare} min={0.2} max={0.55} step={0.01} format={share} onChange={(camShare) => onChange(toSplit({ camShare }), 'cam-share')} />
          {canPick && <Button variant="secondary" className="w-full" onClick={() => setPicking(true)}><Scan /> Marcar a webcam de novo</Button>}
        </>
      )}
    </Panel>
  );
}
