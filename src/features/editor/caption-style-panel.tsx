'use client';

/**
 * Caption styling controls.
 *
 * Every control writes straight into the CaptionStyleConfig that both the
 * preview and the ffmpeg renderer consume, so there is no "apply" step and no
 * chance of the preview drifting from the export.
 */
import { Labelled, Panel, Segments } from '@/components/glass';
import { Choice, Colour, Slide, Toggle } from '@/components/glass/controls';
import { CAPTION_FONTS, CAPTION_PRESETS } from '@/lib/captions/presets';
import { presetNote } from '@/lib/words';
import { cn } from '@/lib/utils';
import type { CaptionStyleConfig } from '@/types';

const WEIGHTS = [
  { value: '400', label: 'Normal' }, { value: '500', label: 'Média' }, { value: '600', label: 'Seminegrito' },
  { value: '700', label: 'Negrito' }, { value: '800', label: 'Extra negrito' }, { value: '900', label: 'Preta' },
];
const ANIMATIONS = [
  { value: 'none', label: 'Nenhuma' }, { value: 'fade', label: 'Surgir' }, { value: 'pop', label: 'Pop' }, { value: 'slide-up', label: 'Subir' },
  { value: 'karaoke', label: 'Karaokê (usa o tempo das palavras)' }, { value: 'active-word', label: 'Destacar a palavra falada' }, { value: 'word-by-word', label: 'Uma palavra por vez' },
];
const px = (v: number) => `${v.toLocaleString('pt-BR')} px`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function CaptionStylePanel({
  enabled = true, onEnabled, style, onChange, onPreset, activePreset,
}: {
  /** Whether this clip has captions at all. */
  enabled?: boolean;
  onEnabled?: (on: boolean) => void;
  style: CaptionStyleConfig;
  onChange: (next: Partial<CaptionStyleConfig>, tag?: string) => void;
  onPreset: (key: string) => void;
  activePreset?: string;
}) {
  return (
    <div className="space-y-6">
      {onEnabled && (
        <Panel className="px-5 py-2">
          <Toggle title="Legendas neste clipe" detail={enabled ? 'Entram no vídeo quando ele é exportado.' : 'Desligadas: o texto fica guardado.'} checked={enabled} onChange={onEnabled} />
        </Panel>
      )}
      <div className={cn('space-y-6', !enabled && 'pointer-events-none opacity-40')} aria-disabled={!enabled} inert={!enabled}>
        <Panel title="Modelo" bare className="grid grid-cols-2 gap-2.5">
          {CAPTION_PRESETS.map((preset) => {
            const on = activePreset === preset.key;
            return (
              <button
                key={preset.key} type="button" aria-pressed={on} onClick={() => onPreset(preset.key)} title={presetNote(preset)}
                className={cn('press min-w-0 rounded-xl p-2.5 text-left', on ? 'bg-primary/15 shadow-[inset_0_0_0_1.5px_oklch(0.74_0.15_var(--hue))]' : 'bg-foreground/[0.06] hover:bg-foreground/10')}
              >
                {/* Captions sit on video, so the sample sits on near-black. */}
                <span
                  className="block truncate rounded-lg bg-black/60 px-2 py-2.5 text-center text-[13px] leading-none"
                  style={{
                    fontFamily: preset.config.fontFamily, fontWeight: preset.config.fontWeight, color: preset.config.color,
                    textTransform: preset.config.textCase === 'upper' ? 'uppercase' : 'none', textShadow: `0 0 3px ${preset.config.strokeColor}`,
                  }}
                >
                  Olha <span style={{ color: preset.config.highlightColor }}>isso</span>
                </span>
                <span className="mt-2 block truncate px-1 text-[13px] font-medium">{preset.name}</span>
              </button>
            );
          })}
        </Panel>

        <Panel title="Letra" className="space-y-5">
          <Labelled label="Fonte" htmlFor="cap-font">
            <Choice id="cap-font" value={style.fontFamily} onChange={(v) => onChange({ fontFamily: v })} options={CAPTION_FONTS.map((f) => ({ value: f.value, label: <span style={{ fontFamily: f.stack }}>{f.label}</span> }))} />
          </Labelled>
          <Labelled label="Peso" htmlFor="cap-weight">
            <Choice id="cap-weight" value={String(style.fontWeight)} onChange={(v) => onChange({ fontWeight: Number(v) })} options={WEIGHTS} />
          </Labelled>
          <Segments
            small label="Maiúsculas" className="sm:w-full [&>button]:flex-1" value={style.textCase} onChange={(v) => onChange({ textCase: v })}
            options={[{ value: 'none', label: 'Normal' }, { value: 'upper', label: 'MAIÚSCULA' }, { value: 'lower', label: 'minúscula' }]}
          />
          <Slide label="Tamanho" value={style.fontSize} min={20} max={160} step={2} format={px} onChange={(v) => onChange({ fontSize: v }, 'fontSize')} />
          <Slide label="Espaço entre letras" value={style.letterSpacing} min={-2} max={16} step={0.5} format={px} onChange={(v) => onChange({ letterSpacing: v }, 'letterSpacing')} />
        </Panel>

        <Panel title="Cores" className="space-y-5">
          <div className="space-y-2">
            <Colour label="Texto" value={style.color} onChange={(v) => onChange({ color: v }, 'color')} />
            <Colour label="Destaque" value={style.highlightColor} onChange={(v) => onChange({ highlightColor: v }, 'highlightColor')} />
            <Colour label="Contorno" value={style.strokeColor} onChange={(v) => onChange({ strokeColor: v }, 'strokeColor')} />
            <Colour label="Fundo" value={style.backgroundColor} onChange={(v) => onChange({ backgroundColor: v }, 'backgroundColor')} />
          </div>
          <Slide label="Contorno" value={style.strokeWidth} min={0} max={16} step={0.5} format={px} onChange={(v) => onChange({ strokeWidth: v }, 'strokeWidth')} />
          <Slide label="Opacidade do fundo" value={style.backgroundOpacity} min={0} max={1} step={0.05} format={pct} onChange={(v) => onChange({ backgroundOpacity: v }, 'bgOpacity')} />
          <Slide label="Sombra" value={style.shadowBlur} min={0} max={30} format={px} onChange={(v) => onChange({ shadowBlur: v }, 'shadowBlur')} />
        </Panel>

        <Panel title="Posição" className="space-y-5">
          <Segments
            small label="Posição" className="sm:w-full [&>button]:flex-1" value={style.position} onChange={(v) => onChange({ position: v })}
            options={[{ value: 'top', label: 'Em cima' }, { value: 'center', label: 'No meio' }, { value: 'bottom', label: 'Embaixo' }]}
          />
          <Slide label="Distância da borda" value={style.marginY} min={0.02} max={0.45} step={0.01} format={pct} onChange={(v) => onChange({ marginY: v }, 'marginY')} />
          <Slide label="Letras por linha" value={style.maxCharsPerLine} min={8} max={60} onChange={(v) => onChange({ maxCharsPerLine: Math.round(v) }, 'chars')} />
          <Slide label="Máximo de linhas" value={style.maxLines} min={1} max={4} onChange={(v) => onChange({ maxLines: Math.round(v) }, 'lines')} />
          <Slide label="Palavras por vez" value={style.wordsPerCue} min={0} max={12} format={(v) => (v === 0 ? 'Automático' : String(Math.round(v)))} onChange={(v) => onChange({ wordsPerCue: Math.round(v) }, 'wordsPerCue')} />
        </Panel>

        <Panel title="Movimento" className="space-y-3">
          <Labelled label="Animação" htmlFor="cap-anim">
            <Choice id="cap-anim" value={style.animation} onChange={(v) => onChange({ animation: v as CaptionStyleConfig['animation'] })} options={ANIMATIONS} />
          </Labelled>
          <Toggle title="Destacar palavras-chave" detail="Pinta as palavras fortes na cor de destaque." checked={style.highlightKeywords} onChange={(v) => onChange({ highlightKeywords: v })} />
          <Toggle title="Palavras-chave em maiúscula" checked={style.uppercaseKeywords} onChange={(v) => onChange({ uppercaseKeywords: v })} />
        </Panel>
      </div>
    </div>
  );
}
