'use client';

/**
 * The layers panel: the title and its style, the footage of the lower panel,
 * everything laid over the picture, effects, sounds and speed. An AI makes the
 * same edits over MCP (src/lib/design/ops.ts); here they can be seen, moved,
 * corrected and removed.
 */
import { useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, Eye, EyeOff, Film, ImageIcon, Link2, Loader2, Music, PenTool, Plus, Shapes, Sparkles, Trash2, Type, Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { describeError } from '@/lib/client/api';
import { planBroll } from '@/lib/design/ops';
import { LOOKS } from '@/lib/design/look';
import {
  ANIMATIONS, brollSchema, EFFECTS, effectSchema, imageLayerSchema, soundSchema, textLayerSchema, videoLayerSchema,
  type Design, type Layer, type TextLayer,
} from '@/lib/design/schema';
import { resolveTextStyle, textArt, TEXT_PRESETS } from '@/lib/design/text';
import { TITLE_ID, titleLayer } from '@/lib/design/title';
import { SFX_NAMES, type SfxSound } from '@/lib/sfx';
import type { ClipLayout } from '@/lib/layout';
import type { AspectRatio } from '@/types';
import { cn, round } from '@/lib/utils';
import type { MediaDto, MediaLibrary } from './use-media-library';

interface DesignPanelProps {
  design: Design;
  onChange: (update: (design: Design) => Design, tag?: string) => void;
  aspectRatio: AspectRatio;
  layout: ClipLayout;
  /** Clip seconds: the playhead, where new things go. */
  time: number;
  duration: number;
  onSeek: (time: number) => void;
  library: MediaLibrary;
}

const ICONS = { text: Type, image: ImageIcon, video: Film, shape: Shapes, svg: PenTool };
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const seconds = (t: number) => `${round(t, 1)}s`;

export function DesignPanel(props: DesignPanelProps) {
  const { design, onChange, layout, library } = props;
  return (
    <div className="space-y-5 pt-2">
      <TitleSection {...props} />
      <BrollSection {...props} />
      <LayersSection {...props} />
      <EffectsSection {...props} />
      <section className="space-y-3 border-t border-border pt-4">
        <LookSelect label="Clip colour" value={design.look} onChange={(look) => onChange((d) => ({ ...d, look }))} />
        {(design.broll.length > 0 || layout.kind === 'react') && (
          <LookSelect label="Footage colour" value={design.brollLook} onChange={(brollLook) => onChange((d) => ({ ...d, brollLook }))} />
        )}
        <Range label="Speed" value={design.speed} min={0.5} max={2} step={0.05} format={(v) => `${v.toFixed(2)}×`} onChange={(speed) => onChange((d) => ({ ...d, speed }), 'speed')} />
      </section>
      <LibrarySection library={library} />
    </div>
  );
}

function TitleSection({ design, onChange, aspectRatio }: DesignPanelProps) {
  const title = design.layers.find((l): l is TextLayer => l.id === TITLE_ID && l.kind === 'text') ?? null;
  const patch = (p: Partial<TextLayer>, tag?: string) =>
    onChange((d) => ({ ...d, layers: d.layers.map((l) => (l.id === TITLE_ID && l.kind === 'text' ? { ...l, ...p } : l)) }), tag);
  const setText = (text: string) => {
    if (!text.trim()) return onChange((d) => ({ ...d, layers: d.layers.filter((l) => l.id !== TITLE_ID) }), 'title-text');
    if (title) return patch({ text: text.slice(0, 500) }, 'title-text');
    const made = titleLayer(text, aspectRatio);
    if (made) onChange((d) => ({ ...d, layers: [...d.layers, made] }), 'title-text');
  };
  return (
    <section className="space-y-2">
      <Label htmlFor="design-title">Title on screen</Label>
      <Textarea id="design-title" rows={2} value={title?.text ?? ''} placeholder="e.g. NEYMAR WAS BETTER THAN *MESSI*?" onChange={(e) => setText(e.target.value)} />
      <p className="text-xs text-muted-foreground">Put a word between *asterisks* to highlight it.</p>
      {title && (
        <>
          <PresetGrid value={title.preset} onChange={(preset) => patch({ preset, style: {} })} />
          <Range
            label="Size" value={resolveTextStyle(title.preset, title.style).size} min={24} max={140} step={1} format={(v) => String(v)}
            onChange={(size) => patch({ style: { ...title.style, size } }, 'title-size')}
          />
          {!title.anchor && <Range label="Height" value={title.y} min={0.05} max={0.95} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(y) => patch({ y }, 'title-y')} />}
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={title.anchor === 'seam'} onChange={(e) => patch({ anchor: e.target.checked ? 'seam' : null })} />
            Keep it where the two panels meet
          </label>
        </>
      )}
    </section>
  );
}

function PresetGrid({ value, onChange }: { value: string; onChange: (key: string) => void }) {
  return (
    <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Text style">
      {TEXT_PRESETS.map((p) => {
        const art = textArt('Abc *1*', p.style, { maxWidth: 900, maxLines: 1, id: `preset-${p.key}` });
        return (
          <button
            key={p.key}
            type="button"
            title={p.description}
            aria-label={p.name}
            aria-pressed={value === p.key}
            onClick={() => onChange(p.key)}
            className={cn('grid h-12 place-items-center overflow-hidden rounded-md border bg-neutral-600 p-1', value === p.key ? 'border-primary ring-1 ring-primary' : 'border-border')}
          >
            {art && (
              <span
                className="block h-10 w-full [&>svg]:size-full"
                dangerouslySetInnerHTML={{ __html: art.svg.includes('viewBox') ? art.svg : art.svg.replace(/^<svg/, `<svg viewBox="0 0 ${art.width} ${art.height}"`) }}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

function BrollSection({ design, onChange, layout, time, duration, onSeek, library }: DesignPanelProps) {
  const [every, setEvery] = useState(5);
  const name = (id: string) => library.items.find((m) => m.id === id)?.name ?? 'Missing media';
  const pieces = [...design.broll].sort((a, b) => a.start - b.start);
  const footage = library.items.filter((m) => m.status === 'ready' && (m.kind === 'video' || m.kind === 'image'));
  const patch = (id: string, p: Partial<Design['broll'][number]>, tag?: string) =>
    onChange((d) => ({ ...d, broll: d.broll.map((b) => (b.id === id ? { ...b, ...p } : b)) }), tag);
  const fill = (m: MediaDto) => {
    const plan = planBroll([{ id: m.id, info: { ...library.media[m.id]!, shots: m.shots } }], { start: 0, end: duration, every });
    onChange((d) => ({ ...d, broll: plan.map((p) => ({ ...p, id: newId('b') })) }));
    toast.success(`${plan.length} shots laid over the clip`);
  };
  return (
    <section className="space-y-2 border-t border-border pt-4">
      <Label>Footage {layout.kind === 'react' ? '(second panel)' : '(full frame)'}</Label>
      {layout.kind !== 'react' && (
        <p className="text-xs text-muted-foreground">To keep the speaker on screen, pick the Speaker + footage layout under Frame.</p>
      )}
      <ul className="space-y-1.5">
        {pieces.map((b, i) => (
          <li key={b.id} className="space-y-1 rounded-md border border-border p-2 text-xs">
            <div className="flex items-center gap-1.5">
              <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => onSeek(b.start)}>
                {name(b.mediaId)}
              </button>
              <Remove label="Remove this footage" onClick={() => onChange((d) => ({ ...d, broll: d.broll.filter((x) => x.id !== b.id) }))} />
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <Seconds label="From" value={b.start} onChange={(start) => patch(b.id, { start })} />
              <Seconds label="To" value={b.end ?? pieces[i + 1]?.start ?? duration} onChange={(end) => patch(b.id, { end })} />
              <Seconds label="Media at" value={b.from} onChange={(from) => patch(b.id, { from })} />
            </div>
          </li>
        ))}
      </ul>
      <MediaSelect
        label="Add footage at the playhead"
        items={footage}
        onPick={(m) =>
          onChange((d) => ({ ...d, broll: [...d.broll, brollSchema.parse({ id: newId('b'), mediaId: m.id, start: round(time, 2), end: round(Math.min(duration, time + 5), 2) })] }))
        }
      />
      {footage.length > 0 && (
        <div className="flex items-end gap-2">
          <div className="w-24">
            <Seconds label="Shot length" value={every} onChange={(v) => setEvery(Math.max(0.5, v))} />
          </div>
          <div className="min-w-0 flex-1">
            <MediaSelect label="Fill the clip with…" items={footage} onPick={fill} />
          </div>
        </div>
      )}
    </section>
  );
}

function LayersSection({ design, onChange, time, duration, onSeek, library }: DesignPanelProps) {
  const [open, setOpen] = useState<string | null>(null);
  const layers = design.layers.filter((l) => l.id !== TITLE_ID);
  const patch = (id: string, p: Partial<Layer>, tag?: string) =>
    onChange((d) => ({ ...d, layers: d.layers.map((l) => (l.id === id ? ({ ...l, ...p } as Layer) : l)) }), tag);
  const move = (id: string, by: number) =>
    onChange((d) => {
      const list = [...d.layers];
      const i = list.findIndex((l) => l.id === id);
      const j = i + by;
      if (i < 0 || j < 0 || j >= list.length) return d;
      [list[i], list[j]] = [list[j]!, list[i]!];
      return { ...d, layers: list };
    });
  const add = (layer: Layer) => {
    onChange((d) => ({ ...d, layers: [...d.layers, layer] }));
    setOpen(layer.id);
  };
  const place = () => ({ start: round(time, 2), end: round(Math.min(duration, time + 3), 2) });
  const label = (l: Layer) =>
    l.name || (l.kind === 'text' ? l.text.replace(/\*/g, '') : 'mediaId' in l ? library.items.find((m) => m.id === l.mediaId)?.name ?? 'Missing media' : l.kind === 'shape' ? l.shape : 'Drawing');

  return (
    <section className="space-y-2 border-t border-border pt-4">
      <Label>Layers</Label>
      <ul className="space-y-1.5">
        {/* The one on top first, as it is seen. */}
        {[...layers].reverse().map((l) => {
          const Icon = ICONS[l.kind];
          return (
            <li key={l.id} className="rounded-md border border-border text-xs">
              <div className="flex items-center gap-1 p-1.5">
                <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                <button
                  type="button"
                  aria-expanded={open === l.id}
                  className="min-w-0 flex-1 truncate text-left hover:underline"
                  onClick={() => {
                    setOpen(open === l.id ? null : l.id);
                    onSeek(l.start + 0.01);
                  }}
                >
                  {label(l)} <span className="text-muted-foreground">{seconds(l.start)}</span>
                </button>
                <IconButton label="Bring forward" onClick={() => move(l.id, 1)}><ArrowUp className="size-3.5" /></IconButton>
                <IconButton label="Send backward" onClick={() => move(l.id, -1)}><ArrowDown className="size-3.5" /></IconButton>
                <IconButton label={l.hidden ? 'Show' : 'Hide'} onClick={() => patch(l.id, { hidden: !l.hidden })}>
                  {l.hidden ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                </IconButton>
                <Remove label="Delete layer" onClick={() => onChange((d) => ({ ...d, layers: d.layers.filter((x) => x.id !== l.id) }))} />
              </div>
              {open === l.id && <LayerFields layer={l} duration={duration} patch={(p, tag) => patch(l.id, p, tag && `${l.id}-${tag}`)} />}
            </li>
          );
        })}
      </ul>
      <Button variant="outline" size="sm" className="w-full" onClick={() => add(textLayerSchema.parse({ id: newId('text'), kind: 'text', text: 'New text', preset: 'simples', y: 0.3, ...place() }))}>
        <Plus className="size-3.5" /> Text
      </Button>
      <MediaSelect
        label="Add a picture or video"
        items={library.items.filter((m) => m.status === 'ready' && (m.kind === 'image' || m.kind === 'video'))}
        onPick={(m) =>
          add(
            (m.kind === 'image' ? imageLayerSchema : videoLayerSchema).parse({
              id: newId(m.kind), kind: m.kind, mediaId: m.id, w: 0.5, y: 0.3, in: { type: 'pop', sec: 0.25 }, ...place(),
            }),
          )
        }
      />
    </section>
  );
}

function LayerFields({ layer, duration, patch }: { layer: Layer; duration: number; patch: (p: Partial<Layer>, tag?: string) => void }) {
  return (
    <div className="space-y-2.5 border-t border-border p-2">
      {layer.kind === 'text' && (
        <>
          <Textarea
            rows={2} aria-label="Text" defaultValue={layer.text}
            onChange={(e) => e.target.value.trim() && patch({ text: e.target.value.slice(0, 500) } as Partial<Layer>, 'text')}
          />
          <PresetGrid value={layer.preset} onChange={(preset) => patch({ preset, style: {} } as Partial<Layer>)} />
          <Range
            label="Size" value={resolveTextStyle(layer.preset, layer.style).size} min={20} max={260} step={1} format={(v) => String(v)}
            onChange={(size) => patch({ style: { ...layer.style, size } } as Partial<Layer>, 'size')}
          />
        </>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Seconds label="Appears" value={layer.start} onChange={(start) => patch({ start })} />
        <Seconds label="Leaves" value={layer.end ?? duration} onChange={(end) => patch({ end })} />
      </div>
      <Range label="Across" value={layer.x} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(x) => patch({ x }, 'x')} />
      <Range label="Down" value={layer.y} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(y) => patch({ y }, 'y')} />
      {'w' in layer && <Range label="Width" value={layer.w} min={0.05} max={1.5} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(w) => patch({ w } as Partial<Layer>, 'w')} />}
      <Range label="Rotation" value={layer.rotate} min={-180} max={180} step={1} format={(v) => `${v}°`} onChange={(rotate) => patch({ rotate }, 'rotate')} />
      <Range label="Opacity" value={layer.opacity} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(opacity) => patch({ opacity }, 'opacity')} />
      <div className="grid grid-cols-2 gap-2">
        {(['in', 'out'] as const).map((side) => (
          <Pick
            key={side}
            label={side === 'in' ? 'Entrance' : 'Exit'}
            value={layer[side]?.type ?? 'none'}
            options={ANIMATIONS.map((a) => ({ value: a, label: a }))}
            onChange={(type) => patch({ [side]: type === 'none' ? null : { type, sec: layer[side]?.sec ?? 0.3 } } as Partial<Layer>)}
          />
        ))}
      </div>
    </div>
  );
}

function EffectsSection({ design, onChange, time, duration, onSeek, library }: DesignPanelProps) {
  const sounds = library.items.filter((m) => m.status === 'ready' && m.hasAudio);
  const start = round(time, 2);
  const remove = (key: 'effects' | 'sounds', id: string) => onChange((d) => ({ ...d, [key]: (d[key] as Array<{ id: string }>).filter((x) => x.id !== id) }));
  return (
    <section className="space-y-2 border-t border-border pt-4">
      <Label>Effects and sounds</Label>
      <ul className="space-y-1">
        {design.effects.map((e) => (
          <TimedRow key={e.id} icon={<Sparkles className="size-3.5" />} name={e.type} at={e.start} onSeek={onSeek} onRemove={() => remove('effects', e.id)} />
        ))}
        {design.sounds.map((s) => (
          <TimedRow
            key={s.id} icon={<Music className="size-3.5" />} name={s.sfx ?? library.items.find((m) => m.id === s.mediaId)?.name ?? 'Missing media'} at={s.start}
            onSeek={onSeek} onRemove={() => remove('sounds', s.id)}
          />
        ))}
      </ul>
      <div className="grid grid-cols-2 gap-2">
        <Pick
          label="Add effect" value="" options={EFFECTS.map((e) => ({ value: e, label: e }))}
          onChange={(type) =>
            onChange((d) => ({ ...d, effects: [...d.effects, effectSchema.parse({ id: newId('fx'), type, start, end: round(Math.min(duration, start + (type === 'flash' ? 0.35 : 1)), 2) })] }))
          }
        />
        <Pick
          label="Add sound" value="" options={[...SFX_NAMES.map((n) => ({ value: n as string, label: n as string })), ...sounds.map((m) => ({ value: `media:${m.id}`, label: m.name }))]}
          onChange={(v) =>
            onChange((d) => ({
              ...d,
              sounds: [...d.sounds, soundSchema.parse({ id: newId('snd'), start, ...(v.startsWith('media:') ? { mediaId: v.slice(6) } : { sfx: v as SfxSound }) })],
            }))
          }
        />
      </div>
    </section>
  );
}

function LibrarySection({ library }: { library: MediaLibrary }) {
  const input = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast.error('The media could not be added', { description: describeError(err).message });
    } finally {
      setBusy(false);
    }
  };
  const sec = (v: string) => (v.trim() ? v.split(':').reduce((acc, p) => acc * 60 + Number(p), 0) : undefined);
  return (
    <section className="space-y-2 border-t border-border pt-4">
      <Label htmlFor="media-link">Media library</Label>
      <div className="flex gap-1.5">
        <Input id="media-link" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="YouTube, TikTok or file link" />
        <Button
          size="icon" variant="outline" aria-label="Import from link" disabled={busy || !url.trim()}
          onClick={() => void run(async () => {
            await library.importLink({ url: url.trim(), from: sec(from), to: sec(to) });
            setUrl('');
          })}
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />}
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <Input aria-label="Take from" value={from} onChange={(e) => setFrom(e.target.value)} placeholder="From (0:30)" />
        <Input aria-label="Take to" value={to} onChange={(e) => setTo(e.target.value)} placeholder="To (1:10)" />
      </div>
      <input
        ref={input} type="file" accept="video/*,image/*,audio/*" className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void run(() => library.upload(file));
        }}
      />
      <Button size="sm" variant="outline" className="w-full" disabled={busy} onClick={() => input.current?.click()}>
        <Upload className="size-3.5" /> Upload a file
      </Button>
      <ul className="max-h-56 space-y-1 overflow-y-auto">
        {library.items.map((m) => (
          <li key={m.id} className="flex items-center gap-1.5 rounded-md border border-border p-1.5 text-xs">
            {m.status === 'processing' ? <Loader2 className="size-3.5 animate-spin" /> : m.kind === 'image' ? <ImageIcon className="size-3.5" /> : m.kind === 'audio' ? <Music className="size-3.5" /> : <Film className="size-3.5" />}
            <span className="min-w-0 flex-1 truncate" title={m.error ?? m.note ?? undefined}>{m.name}</span>
            <span className={cn('shrink-0', m.status === 'failed' ? 'text-destructive' : 'text-muted-foreground')}>
              {m.status === 'failed' ? 'failed' : m.durationSec ? seconds(m.durationSec) : ''}
            </span>
            <Remove label={`Delete ${m.name} from the library`} onClick={() => window.confirm(`Delete "${m.name}" from the library? Clips that use it lose it.`) && void run(() => library.remove(m.id))} />
          </li>
        ))}
      </ul>
    </section>
  );
}

// --- Small parts ------------------------------------------------------------------

function TimedRow(p: { icon: React.ReactNode; name: string; at: number; onSeek: (t: number) => void; onRemove: () => void }) {
  return (
    <li className="flex items-center gap-1.5 rounded-md border border-border p-1.5 text-xs">
      <span className="text-muted-foreground">{p.icon}</span>
      <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => p.onSeek(p.at)}>
        {p.name} <span className="text-muted-foreground">{seconds(p.at)}</span>
      </button>
      <Remove label={`Remove ${p.name}`} onClick={p.onRemove} />
    </li>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" title={label} aria-label={label} onClick={onClick} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
      {children}
    </button>
  );
}
const Remove = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <IconButton label={label} onClick={onClick}><Trash2 className="size-3.5" /></IconButton>
);

function Seconds({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label className="block space-y-0.5 text-[11px] text-muted-foreground">
      {label}
      <Input
        type="number" min={0} step={0.1} value={round(value, 2)} className="h-7 px-2 text-xs text-foreground"
        onChange={(e) => Number.isFinite(e.target.valueAsNumber) && onChange(Math.max(0, e.target.valueAsNumber))}
      />
    </label>
  );
}

function Range(p: { label: string; value: number; min: number; max: number; step: number; format: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span>{p.label}</span>
        <span className="tabular-nums text-muted-foreground">{p.format(p.value)}</span>
      </div>
      <Slider aria-label={p.label} value={[p.value]} min={p.min} max={p.max} step={p.step} onValueChange={([v]) => p.onChange(v!)} />
    </div>
  );
}

function Pick(p: { label: string; value: string; options: Array<{ value: string; label: string }>; onChange: (v: string) => void }) {
  return (
    <Select value={p.value} onValueChange={p.onChange}>
      <SelectTrigger className="h-8 w-full text-xs" aria-label={p.label}>
        <SelectValue placeholder={p.label} />
      </SelectTrigger>
      <SelectContent>
        {p.options.map((o) => (
          <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Picks one and goes back to its label, ready for the next. */
function MediaSelect({ label, items, onPick }: { label: string; items: MediaDto[]; onPick: (m: MediaDto) => void }) {
  if (!items.length) return <p className="text-xs text-muted-foreground">{label}: import a video or picture below first.</p>;
  return <Pick label={label} value="" options={items.map((m) => ({ value: m.id, label: m.name }))} onChange={(id) => onPick(items.find((m) => m.id === id)!)} />;
}

function LookSelect({ label, value, onChange }: { label: string; value: Design['look']; onChange: (look: Design['look']) => void }) {
  const key = value === null ? 'none' : Object.keys(LOOKS).find((k) => JSON.stringify(LOOKS[k]) === JSON.stringify(value)) ?? 'custom';
  return (
    <div className="grid grid-cols-2 items-center gap-2 text-xs">
      <span>{label}</span>
      <Pick
        label={label} value={key}
        options={[{ value: 'none', label: 'Original' }, ...Object.keys(LOOKS).map((k) => ({ value: k, label: k })), ...(key === 'custom' ? [{ value: 'custom', label: 'Custom' }] : [])]}
        onChange={(k) => k !== 'custom' && onChange(k === 'none' ? null : LOOKS[k]!)}
      />
    </div>
  );
}
