'use client';

/**
 * What is laid over the picture: the title and its look, the footage, every
 * layer, effects, sounds, colour and speed, and the library they come from.
 * An AI makes the same edits over MCP (src/lib/design/ops.ts); here they can
 * be seen, moved, corrected and removed.
 */
import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, Film, ImageIcon, Link2, Music, PenTool, Plus, Shapes, Sparkles, Trash2, Type, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { Panel } from '@/components/glass';
import { Choice, Slide, Toggle } from '@/components/glass/controls';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { describeError } from '@/lib/client/api';
import { LOOKS } from '@/lib/design/look';
import { planBroll } from '@/lib/design/ops';
import {
  ANIMATIONS, brollSchema, EFFECTS, effectSchema, imageLayerSchema, soundSchema, textLayerSchema, videoLayerSchema,
  type AnimationName, type Design, type Layer, type TextLayer,
} from '@/lib/design/schema';
import { resolveTextStyle, textArt, TEXT_PRESETS } from '@/lib/design/text';
import { TITLE_ID, titleLayer } from '@/lib/design/title';
import type { ClipLayout } from '@/lib/layout';
import { SFX_NAMES, type SfxSound } from '@/lib/sfx';
import { cn, round } from '@/lib/utils';
import type { AspectRatio } from '@/types';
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
const LOOK_WORDS: Record<string, string> = { vivo: 'Vivo', cinema: 'Cinema', frio: 'Frio', quente: 'Quente', pb: 'Preto e branco', claro: 'Claro' };
const EFFECT_WORDS: Record<(typeof EFFECTS)[number], string> = { flash: 'Clarão', shake: 'Tremida', blur: 'Desfoque', bw: 'Preto e branco', darken: 'Escurecer' };
const SHAPE_WORDS: Record<string, string> = { rect: 'Retângulo', ellipse: 'Círculo', ring: 'Anel', arrow: 'Seta', line: 'Linha' };
const MOTION_WORDS: Record<AnimationName, string> = {
  none: 'Nenhuma', fade: 'Suave', pop: 'Salto', zoom: 'Zoom', 'slide-up': 'Para cima', 'slide-down': 'Para baixo', 'slide-left': 'Para a esquerda', 'slide-right': 'Para a direita',
};
const SOUND_WORDS: Record<SfxSound, string> = {
  whoosh: 'Vento', pop: 'Estalo', boom: 'Impacto', riser: 'Subida', click: 'Clique', ding: 'Sino', camera: 'Câmera', glitch: 'Falha', suspense: 'Suspense', beep: 'Bipe', wrong: 'Errado', crowd: 'Torcida',
};

const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const seconds = (t: number) => `${round(t, 1).toLocaleString('pt-BR')} s`;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const note = 'text-[13px] leading-[18px] text-muted-foreground';

export function DesignPanel(props: DesignPanelProps) {
  const { design, onChange, layout, library } = props;
  return (
    <>
      <TitleSection {...props} />
      <LayersSection {...props} />
      <FootageSection {...props} />
      <EffectsSection {...props} />
      <Panel title="Cor e ritmo" className="space-y-4">
        <LookChoice label="Cor do clipe" value={design.look} onChange={(look) => onChange((d) => ({ ...d, look }))} />
        {(design.broll.length > 0 || layout.kind === 'react') && <LookChoice label="Cor dos lances" value={design.brollLook} onChange={(brollLook) => onChange((d) => ({ ...d, brollLook }))} />}
        <Slide label="Velocidade" value={design.speed} min={0.5} max={2} step={0.05} format={(v) => `${v.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}×`} onChange={(speed) => onChange((d) => ({ ...d, speed }), 'speed')} />
      </Panel>
      <LibrarySection library={library} />
    </>
  );
}

function TitleSection({ design, onChange, aspectRatio }: DesignPanelProps) {
  const title = design.layers.find((l): l is TextLayer => l.id === TITLE_ID && l.kind === 'text') ?? null;
  const patch = (p: Partial<TextLayer>, tag?: string) => onChange((d) => ({ ...d, layers: d.layers.map((l) => (l.id === TITLE_ID && l.kind === 'text' ? { ...l, ...p } : l)) }), tag);
  const setText = (text: string) => {
    if (!text.trim()) return onChange((d) => ({ ...d, layers: d.layers.filter((l) => l.id !== TITLE_ID) }), 'title-text');
    if (title) return patch({ text: text.slice(0, 500) }, 'title-text');
    const made = titleLayer(text, aspectRatio);
    if (made) onChange((d) => ({ ...d, layers: [...d.layers, made] }), 'title-text');
  };
  return (
    <Panel title="Título na tela" className="space-y-4">
      <div className="space-y-2">
        <Textarea aria-label="Título na tela" rows={2} value={title?.text ?? ''} placeholder="NEYMAR FOI MELHOR QUE O *MESSI*?" onChange={(e) => setText(e.target.value)} />
        <p className={note}>Ponha *asteriscos* em volta da palavra que deve se destacar.</p>
      </div>
      {title && (
        <>
          <TextLooks value={title.preset} onChange={(preset) => patch({ preset, style: {} })} />
          <Slide label="Tamanho" value={resolveTextStyle(title.preset, title.style).size} min={24} max={140} onChange={(size) => patch({ style: { ...title.style, size } }, 'title-size')} />
          <Toggle title="Prender na divisa" detail="Fica onde os dois painéis se encontram." checked={title.anchor === 'seam'} onChange={(on) => patch({ anchor: on ? 'seam' : null })} />
          {!title.anchor && <Slide label="Altura" value={title.y} min={0.05} max={0.95} step={0.01} format={pct} onChange={(y) => patch({ y }, 'title-y')} />}
        </>
      )}
    </Panel>
  );
}

/** Each text style drawn as it renders. */
function TextLooks({ value, onChange }: { value: string; onChange: (key: string) => void }) {
  return (
    <div className="grid grid-cols-3 gap-2" role="group" aria-label="Estilo do texto">
      {TEXT_PRESETS.map((p) => {
        const art = textArt('Abc *1*', p.style, { maxWidth: 900, maxLines: 1, id: `preset-${p.key}` });
        const on = value === p.key;
        return (
          <button key={p.key} type="button" aria-pressed={on} onClick={() => onChange(p.key)} className={cn('press min-w-0 overflow-hidden rounded-lg p-1.5 text-center', on ? 'bg-primary/20 shadow-[inset_0_0_0_1.5px_oklch(0.74_0.15_var(--hue))]' : 'bg-foreground/[0.12] hover:bg-foreground/[0.16]')}>
            <span className="block h-10 w-full [&>svg]:size-full" aria-hidden dangerouslySetInnerHTML={art ? { __html: art.svg.includes('viewBox') ? art.svg : art.svg.replace(/^<svg/, `<svg viewBox="0 0 ${art.width} ${art.height}"`) } : undefined} />
            <span className={cn('block truncate text-[12px] leading-4', on ? 'text-tint' : 'text-muted-foreground')}>{p.name}</span>
          </button>
        );
      })}
    </div>
  );
}

function LayersSection({ design, onChange, time, duration, onSeek, library }: DesignPanelProps) {
  const [open, setOpen] = useState<string | null>(null);
  const layers = design.layers.filter((l) => l.id !== TITLE_ID);
  const patch = (id: string, p: Partial<Layer>, tag?: string) => onChange((d) => ({ ...d, layers: d.layers.map((l) => (l.id === id ? ({ ...l, ...p } as Layer) : l)) }), tag);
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
  const name = (l: Layer) =>
    l.name || (l.kind === 'text' ? l.text.replace(/\*/g, '') : 'mediaId' in l ? library.items.find((m) => m.id === l.mediaId)?.name ?? 'Arquivo apagado' : l.kind === 'shape' ? SHAPE_WORDS[l.shape] : 'Desenho');

  return (
    <Panel title="Camadas" className="space-y-3 p-3">
      {layers.length > 0 && (
        <ul className="space-y-1">
          {/* The one on top first, as it is seen. */}
          {[...layers].reverse().map((l) => {
            const Icon = ICONS[l.kind];
            const on = open === l.id;
            return (
              <li key={l.id} className={cn('rounded-xl', on && 'bg-foreground/[0.05]')}>
                <div className="flex min-h-11 items-center gap-1 pl-2.5 pr-1">
                  <button type="button" aria-expanded={on} className={cn('flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-2 text-left text-[15px] leading-5', l.hidden && 'opacity-45')} onClick={() => { setOpen(on ? null : l.id); onSeek(l.start + 0.01); }}>
                    <Icon className={cn('size-[18px] shrink-0', on ? 'text-tint' : 'text-foreground/50')} />
                    <span className="min-w-0 flex-1 truncate">{name(l)}</span>
                    <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{seconds(l.start)}</span>
                  </button>
                  <Small label={l.hidden ? 'Mostrar' : 'Esconder'} icon={l.hidden ? EyeOff : Eye} onClick={() => patch(l.id, { hidden: !l.hidden })} />
                </div>
                {on && (
                  <div className="space-y-4 px-2.5 pb-3 pt-1">
                    <LayerFields layer={l} duration={duration} patch={(p, tag) => patch(l.id, p, tag && `${l.id}-${tag}`)} />
                    <div className="flex items-center gap-1">
                      <Small label="Trazer para a frente" icon={ArrowUp} onClick={() => move(l.id, 1)} />
                      <Small label="Mandar para trás" icon={ArrowDown} onClick={() => move(l.id, -1)} />
                      <Button size="sm" variant="ghost" className="ml-auto text-destructive hover:text-destructive" onClick={() => onChange((d) => ({ ...d, layers: d.layers.filter((x) => x.id !== l.id) }))}><Trash2 /> Apagar</Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={() => add(textLayerSchema.parse({ id: newId('text'), kind: 'text', text: 'Novo texto', preset: 'simples', y: 0.3, ...place() }))}><Plus /> Texto</Button>
        <Add
          label="Mídia" empty="Envie ou importe um arquivo primeiro"
          options={visuals(library).map((m) => ({ value: m.id, label: m.name }))}
          onPick={(id) => {
            const m = library.items.find((x) => x.id === id)!;
            add((m.kind === 'image' ? imageLayerSchema : videoLayerSchema).parse({ id: newId(m.kind!), kind: m.kind, mediaId: m.id, w: 0.5, y: 0.3, in: { type: 'pop', sec: 0.25 }, ...place() }));
          }}
        />
      </div>
    </Panel>
  );
}

function LayerFields({ layer, duration, patch }: { layer: Layer; duration: number; patch: (p: Partial<Layer>, tag?: string) => void }) {
  return (
    <>
      {layer.kind === 'text' && (
        <>
          <Textarea rows={2} aria-label="Texto" defaultValue={layer.text} onChange={(e) => e.target.value.trim() && patch({ text: e.target.value.slice(0, 500) } as Partial<Layer>, 'text')} />
          <TextLooks value={layer.preset} onChange={(preset) => patch({ preset, style: {} } as Partial<Layer>)} />
          <Slide label="Tamanho" value={resolveTextStyle(layer.preset, layer.style).size} min={20} max={260} onChange={(size) => patch({ style: { ...layer.style, size } } as Partial<Layer>, 'size')} />
        </>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Seconds label="Aparece" value={layer.start} onChange={(start) => patch({ start })} />
        <Seconds label="Some" value={layer.end ?? duration} onChange={(end) => patch({ end })} />
      </div>
      <Slide label="Para o lado" value={layer.x} min={0} max={1} step={0.01} format={pct} onChange={(x) => patch({ x }, 'x')} />
      <Slide label="Altura" value={layer.y} min={0} max={1} step={0.01} format={pct} onChange={(y) => patch({ y }, 'y')} />
      {'w' in layer && <Slide label="Largura" value={layer.w} min={0.05} max={1.5} step={0.01} format={pct} onChange={(w) => patch({ w } as Partial<Layer>, 'w')} />}
      <Slide label="Girar" value={layer.rotate} min={-180} max={180} format={(v) => `${v}°`} onChange={(rotate) => patch({ rotate }, 'rotate')} />
      <Slide label="Opacidade" value={layer.opacity} min={0} max={1} step={0.05} format={pct} onChange={(opacity) => patch({ opacity }, 'opacity')} />
      <div className="grid grid-cols-2 gap-2">
        {(['in', 'out'] as const).map((side) => (
          <div key={side} className="space-y-1.5">
            <p className={note}>{side === 'in' ? 'Entrada' : 'Saída'}</p>
            <Choice
              label={side === 'in' ? 'Entrada' : 'Saída'} value={layer[side]?.type ?? 'none'} options={ANIMATIONS.map((a) => ({ value: a, label: MOTION_WORDS[a] }))}
              onChange={(type) => patch({ [side]: type === 'none' ? null : { type, sec: layer[side]?.sec ?? 0.3 } } as Partial<Layer>)}
            />
          </div>
        ))}
      </div>
    </>
  );
}

function FootageSection({ design, onChange, layout, time, duration, onSeek, library }: DesignPanelProps) {
  const [every, setEvery] = useState(5);
  const pieces = [...design.broll].sort((a, b) => a.start - b.start);
  const options = visuals(library).map((m) => ({ value: m.id, label: m.name }));
  const patch = (id: string, p: Partial<Design['broll'][number]>) => onChange((d) => ({ ...d, broll: d.broll.map((b) => (b.id === id ? { ...b, ...p } : b)) }));
  const fill = (id: string) => {
    const m = library.items.find((x) => x.id === id)!;
    const plan = planBroll([{ id, info: { ...library.media[id]!, shots: m.shots } }], { start: 0, end: duration, every });
    onChange((d) => ({ ...d, broll: plan.map((p) => ({ ...p, id: newId('b') })) }));
    toast.success(plan.length === 1 ? '1 lance no clipe' : `${plan.length} lances no clipe`);
  };
  return (
    <Panel title="Lances" className="space-y-3">
      <p className={note}>{layout.kind === 'react' ? 'Aparecem no painel que não é da fala.' : 'Cobrem a tela inteira. Para manter quem fala à vista, escolha “Fala e lances” em Quadro.'}</p>
      {pieces.map((b, i) => (
        <div key={b.id} className="well space-y-2 p-3">
          <div className="flex items-center gap-1">
            <button type="button" className="min-w-0 flex-1 truncate rounded-md text-left text-[15px] hover:text-tint" onClick={() => onSeek(b.start)}>{library.items.find((m) => m.id === b.mediaId)?.name ?? 'Arquivo apagado'}</button>
            <Small label="Tirar este lance" icon={Trash2} onClick={() => onChange((d) => ({ ...d, broll: d.broll.filter((x) => x.id !== b.id) }))} />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Seconds label="De" value={b.start} onChange={(start) => patch(b.id, { start })} />
            <Seconds label="Até" value={b.end ?? pieces[i + 1]?.start ?? duration} onChange={(end) => patch(b.id, { end })} />
            <Seconds label="No vídeo, em" value={b.from} onChange={(from) => patch(b.id, { from })} />
          </div>
        </div>
      ))}
      <Add
        label="Lance neste ponto" empty="Envie ou importe um vídeo primeiro" options={options}
        onPick={(mediaId) => onChange((d) => ({ ...d, broll: [...d.broll, brollSchema.parse({ id: newId('b'), mediaId, start: round(time, 2), end: round(Math.min(duration, time + 5), 2) })] }))}
      />
      {options.length > 0 && (
        <div className="flex items-end gap-2">
          <div className="w-24 shrink-0"><Seconds label="Cada lance" value={every} onChange={(v) => setEvery(Math.max(0.5, v))} /></div>
          <div className="min-w-0 flex-1"><Add label="Encher o clipe" options={options} onPick={fill} /></div>
        </div>
      )}
    </Panel>
  );
}

function EffectsSection({ design, onChange, time, duration, onSeek, library }: DesignPanelProps) {
  const start = round(time, 2);
  const remove = (key: 'effects' | 'sounds', id: string) => onChange((d) => ({ ...d, [key]: (d[key] as Array<{ id: string }>).filter((x) => x.id !== id) }));
  const rows = [
    ...design.effects.map((e) => ({ id: e.id, key: 'effects' as const, icon: Sparkles, name: EFFECT_WORDS[e.type], at: e.start })),
    ...design.sounds.map((s) => ({ id: s.id, key: 'sounds' as const, icon: Music, name: s.sfx ? SOUND_WORDS[s.sfx] : library.items.find((m) => m.id === s.mediaId)?.name ?? 'Arquivo apagado', at: s.start })),
  ].sort((a, b) => a.at - b.at);
  return (
    <Panel title="Efeitos e sons" className="space-y-3 p-3">
      {rows.length > 0 && (
        <ul>
          {rows.map((r) => (
            <li key={r.id} className="flex min-h-11 items-center gap-1 pl-2.5 pr-1">
              <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-2 text-left text-[15px] leading-5 hover:text-tint" onClick={() => onSeek(r.at)}>
                <r.icon className="size-[18px] shrink-0 text-foreground/50" />
                <span className="min-w-0 flex-1 truncate">{r.name}</span>
                <span className="text-[13px] tabular-nums text-muted-foreground">{seconds(r.at)}</span>
              </button>
              <Small label={`Tirar ${r.name}`} icon={Trash2} onClick={() => remove(r.key, r.id)} />
            </li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Add
          label="Efeito" options={EFFECTS.map((e) => ({ value: e, label: EFFECT_WORDS[e] }))}
          onPick={(type) => onChange((d) => ({ ...d, effects: [...d.effects, effectSchema.parse({ id: newId('fx'), type, start, end: round(Math.min(duration, start + (type === 'flash' ? 0.35 : 1)), 2) })] }))}
        />
        <Add
          label="Som" options={[...SFX_NAMES.map((n) => ({ value: n as string, label: SOUND_WORDS[n] })), ...library.items.filter((m) => m.status === 'ready' && m.hasAudio).map((m) => ({ value: `media:${m.id}`, label: m.name }))]}
          onPick={(v) => onChange((d) => ({ ...d, sounds: [...d.sounds, soundSchema.parse({ id: newId('snd'), start, ...(v.startsWith('media:') ? { mediaId: v.slice(6) } : { sfx: v as SfxSound }) })] }))}
        />
      </div>
    </Panel>
  );
}

function LibrarySection({ library }: { library: MediaLibrary }) {
  const input = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<MediaDto | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast.error('Não deu para adicionar', { description: describeError(err).message });
    } finally {
      setBusy(false);
    }
  };
  const sec = (v: string) => (v.trim() ? v.split(':').reduce((acc, p) => acc * 60 + Number(p), 0) : undefined);
  const link = () => run(async () => {
    await library.importLink({ url: url.trim(), from: sec(from), to: sec(to) });
    setUrl('');
  });
  return (
    <Panel title="Arquivos" className="space-y-3" trailing={<Button size="sm" variant="ghost" disabled={busy} onClick={() => input.current?.click()}><Upload /> Enviar</Button>}>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (url.trim() && !busy) void link(); }}>
        <Input aria-label="Link" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Link do YouTube ou TikTok" />
        <Button type="submit" size="icon" variant="secondary" aria-label="Importar do link" disabled={busy || !url.trim()}>{busy ? <Spinner className="size-4" /> : <Link2 />}</Button>
      </form>
      {url.trim() && (
        <div className="grid grid-cols-2 gap-2">
          <Input aria-label="Do minuto" value={from} onChange={(e) => setFrom(e.target.value)} placeholder="De 0:30" />
          <Input aria-label="Até o minuto" value={to} onChange={(e) => setTo(e.target.value)} placeholder="Até 1:10" />
        </div>
      )}
      {library.items.length > 0 ? (
        <ul className="-mx-2 max-h-64 overflow-y-auto">
          {library.items.map((m) => {
            const Icon = m.kind === 'image' ? ImageIcon : m.kind === 'audio' ? Music : Film;
            return (
              <li key={m.id} className="flex min-h-11 items-center gap-2.5 pl-2 pr-1 text-[15px]">
                {m.status === 'processing' ? <Spinner className="size-[18px]" /> : <Icon className="size-[18px] shrink-0 text-foreground/50" />}
                <span className="min-w-0 flex-1 truncate" title={m.error ?? m.note ?? m.name}>{m.name}</span>
                <span className={cn('shrink-0 text-[13px] tabular-nums', m.status === 'failed' ? 'text-destructive' : 'text-muted-foreground')}>{m.status === 'failed' ? 'Falhou' : m.durationSec ? seconds(m.durationSec) : ''}</span>
                <Small label={`Apagar ${m.name}`} icon={Trash2} onClick={() => setAsking(m)} />
              </li>
            );
          })}
        </ul>
      ) : library.loaded && <p className={note}>Vídeos, fotos e sons que você envia ficam aqui, para qualquer clipe.</p>}
      <input ref={input} type="file" accept="video/*,image/*,audio/*" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void run(() => library.upload(file)); }} />
      <ConfirmDialog
        open={asking !== null} onOpenChange={(o) => !o && setAsking(null)} title={`Apagar “${asking?.name ?? ''}”?`} description="Os clipes que usam este arquivo ficam sem ele." confirmLabel="Apagar" destructive
        onConfirm={() => { const m = asking; setAsking(null); if (m) void library.remove(m.id).catch((err) => toast.error('Não deu para apagar', { description: describeError(err).message })); }}
      />
    </Panel>
  );
}

// --- Small parts ------------------------------------------------------------------

const visuals = (library: MediaLibrary) => library.items.filter((m) => m.status === 'ready' && (m.kind === 'video' || m.kind === 'image'));

function Small({ label, icon: Icon, onClick }: { label: string; icon: React.ComponentType<{ className?: string }>; onClick: () => void }) {
  return (
    <button type="button" title={label} aria-label={label} onClick={onClick} className="press grid size-9 shrink-0 place-items-center rounded-full text-foreground/45 hover:bg-foreground/10 hover:text-foreground">
      <Icon className="size-[17px]" />
    </button>
  );
}

/** A time in seconds. Emptying the field changes nothing until a number is in it. */
function Seconds({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label className={cn('block space-y-1.5', note)}>
      <span className="block truncate">{label}</span>
      <Input type="number" min={0} step={0.1} value={round(value, 2)} className="h-10 px-3 tabular-nums text-foreground" onChange={(e) => Number.isFinite(e.target.valueAsNumber) && onChange(Math.max(0, e.target.valueAsNumber))} />
    </label>
  );
}

/** Adds the one picked and goes back to its name, ready for the next. */
function Add({ label, options, onPick, empty }: { label: string; options: Array<{ value: string; label: string }>; onPick: (value: string) => void; empty?: string }) {
  return (
    <Select value="" onValueChange={onPick} disabled={!options.length}>
      <SelectTrigger aria-label={`Adicionar: ${label}`} title={options.length ? undefined : empty}>
        <span className="flex min-w-0 items-center gap-2 text-foreground [&_svg]:size-4"><Plus /><span className="truncate"><SelectValue placeholder={label} /></span></span>
      </SelectTrigger>
      <SelectContent>{options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
    </Select>
  );
}

function LookChoice({ label, value, onChange }: { label: string; value: Design['look']; onChange: (look: Design['look']) => void }) {
  const key = value === null ? 'none' : Object.keys(LOOKS).find((k) => JSON.stringify(LOOKS[k]) === JSON.stringify(value)) ?? 'custom';
  return (
    <div className="grid grid-cols-2 items-center gap-3">
      <span className="text-[15px]">{label}</span>
      <Choice
        label={label} value={key} onChange={(k) => k !== 'custom' && onChange(k === 'none' ? null : LOOKS[k]!)}
        options={[{ value: 'none', label: 'Original' }, ...Object.keys(LOOKS).map((k) => ({ value: k, label: LOOK_WORDS[k] ?? k })), ...(key === 'custom' ? [{ value: 'custom', label: 'Sob medida' }] : [])]}
      />
    </div>
  );
}
