'use client';

/**
 * Caption styling controls.
 *
 * Every control writes straight into the CaptionStyleConfig that both the
 * preview and the ffmpeg renderer consume, so there is no "apply" step and no
 * chance of the preview drifting from the export.
 */
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CAPTION_FONTS, CAPTION_PRESETS } from '@/lib/captions/presets';
import { cn } from '@/lib/utils';
import type { CaptionStyleConfig } from '@/types';

export function CaptionStylePanel({
  enabled = true,
  onEnabled,
  style,
  onChange,
  onPreset,
  activePreset,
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
        <div className="flex items-center justify-between rounded-lg border border-border p-3">
          <div className="pr-4">
            <Label htmlFor="cap-enabled" className="cursor-pointer">
              Captions on this clip
            </Label>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {enabled ? 'Burned into the video when it is exported.' : 'Off: the clip exports without captions. The text is kept.'}
            </p>
          </div>
          <Switch id="cap-enabled" checked={enabled} onCheckedChange={onEnabled} />
        </div>
      )}
      <div className={cn('space-y-6', !enabled && 'pointer-events-none opacity-50')} aria-disabled={!enabled}>
      {/* Presets */}
      <section className="space-y-2">
        <Label>Preset</Label>
        <div className="grid grid-cols-2 gap-2">
          {CAPTION_PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              onClick={() => onPreset(preset.key)}
              title={preset.description}
              className={cn(
                'rounded-lg border p-2.5 text-left transition-all',
                activePreset === preset.key
                  ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                  : 'border-border hover:border-primary/40 hover:bg-accent/40',
              )}
            >
              <span className="block text-xs font-semibold">{preset.name}</span>
              {/* Captions are burned over video, so the sample has to sit on a
                  dark surface whatever the app theme. On a light card, white
                  caption text on a white background was invisible. */}
              <span
                className="mt-1.5 block truncate rounded bg-neutral-900 px-1.5 py-1 text-[10px] leading-none"
                style={{
                  fontFamily: preset.config.fontFamily,
                  fontWeight: preset.config.fontWeight,
                  color: preset.config.color,
                  textTransform: preset.config.textCase === 'upper' ? 'uppercase' : 'none',
                  textShadow: `0 0 3px ${preset.config.strokeColor}`,
                }}
              >
                Sample text
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Typography */}
      <section className="space-y-4">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Typography</h4>

        <div className="space-y-1.5">
          <Label htmlFor="cap-font">Font</Label>
          <Select value={style.fontFamily} onValueChange={(v) => onChange({ fontFamily: v })}>
            <SelectTrigger id="cap-font">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CAPTION_FONTS.map((f) => (
                <SelectItem key={f.value} value={f.value}>
                  <span style={{ fontFamily: f.stack }}>{f.label}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <NumberSlider
          label="Size"
          value={style.fontSize}
          min={20}
          max={160}
          step={2}
          suffix="px"
          onChange={(v) => onChange({ fontSize: v }, 'fontSize')}
        />

        <div className="space-y-1.5">
          <Label htmlFor="cap-weight">Weight</Label>
          <Select
            value={String(style.fontWeight)}
            onValueChange={(v) => onChange({ fontWeight: Number(v) })}
          >
            <SelectTrigger id="cap-weight">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[400, 500, 600, 700, 800, 900].map((w) => (
                <SelectItem key={w} value={String(w)}>
                  {w === 400 ? 'Regular' : w === 500 ? 'Medium' : w === 600 ? 'Semibold' : w === 700 ? 'Bold' : w === 800 ? 'Extrabold' : 'Black'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label>Letter case</Label>
          <SegmentedControl
            value={style.textCase}
            onChange={(v) => onChange({ textCase: v as CaptionStyleConfig['textCase'] })}
            options={[
              { value: 'none', label: 'Normal' },
              { value: 'upper', label: 'UPPER' },
              { value: 'lower', label: 'lower' },
            ]}
          />
        </div>

        <NumberSlider
          label="Letter spacing"
          value={style.letterSpacing}
          min={-2}
          max={16}
          step={0.5}
          suffix="px"
          onChange={(v) => onChange({ letterSpacing: v }, 'letterSpacing')}
        />
      </section>

      {/* Colours */}
      <section className="space-y-4">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Colours</h4>

        <div className="grid grid-cols-2 gap-3">
          <ColorField label="Text" value={style.color} onChange={(v) => onChange({ color: v }, 'color')} />
          <ColorField
            label="Highlight"
            value={style.highlightColor}
            onChange={(v) => onChange({ highlightColor: v }, 'highlightColor')}
          />
          <ColorField
            label="Outline"
            value={style.strokeColor}
            onChange={(v) => onChange({ strokeColor: v }, 'strokeColor')}
          />
          <ColorField
            label="Background"
            value={style.backgroundColor}
            onChange={(v) => onChange({ backgroundColor: v }, 'backgroundColor')}
          />
        </div>

        <NumberSlider
          label="Outline width"
          value={style.strokeWidth}
          min={0}
          max={16}
          step={0.5}
          suffix="px"
          onChange={(v) => onChange({ strokeWidth: v }, 'strokeWidth')}
        />
        <NumberSlider
          label="Background opacity"
          value={style.backgroundOpacity}
          min={0}
          max={1}
          step={0.05}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => onChange({ backgroundOpacity: v }, 'bgOpacity')}
        />
        <NumberSlider
          label="Shadow blur"
          value={style.shadowBlur}
          min={0}
          max={30}
          step={1}
          suffix="px"
          onChange={(v) => onChange({ shadowBlur: v }, 'shadowBlur')}
        />
      </section>

      {/* Layout */}
      <section className="space-y-4">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Layout</h4>

        <div className="space-y-1.5">
          <Label>Position</Label>
          <SegmentedControl
            value={style.position}
            onChange={(v) => onChange({ position: v as CaptionStyleConfig['position'] })}
            options={[
              { value: 'top', label: 'Top' },
              { value: 'center', label: 'Middle' },
              { value: 'bottom', label: 'Bottom' },
            ]}
          />
        </div>

        <NumberSlider
          label="Distance from edge"
          value={style.marginY}
          min={0.02}
          max={0.45}
          step={0.01}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => onChange({ marginY: v }, 'marginY')}
        />
        <NumberSlider
          label="Characters per line"
          value={style.maxCharsPerLine}
          min={8}
          max={60}
          step={1}
          onChange={(v) => onChange({ maxCharsPerLine: Math.round(v) }, 'chars')}
        />
        <NumberSlider
          label="Maximum lines"
          value={style.maxLines}
          min={1}
          max={4}
          step={1}
          onChange={(v) => onChange({ maxLines: Math.round(v) }, 'lines')}
        />
        <NumberSlider
          label="Words per cue"
          value={style.wordsPerCue}
          min={0}
          max={12}
          step={1}
          format={(v) => (v === 0 ? 'Auto' : String(Math.round(v)))}
          onChange={(v) => onChange({ wordsPerCue: Math.round(v) }, 'wordsPerCue')}
        />
      </section>

      {/* Animation */}
      <section className="space-y-4">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Animation</h4>

        <div className="space-y-1.5">
          <Label htmlFor="cap-anim">Style</Label>
          <Select
            value={style.animation}
            onValueChange={(v) => onChange({ animation: v as CaptionStyleConfig['animation'] })}
          >
            <SelectTrigger id="cap-anim">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[
                { value: 'none', label: 'None' },
                { value: 'fade', label: 'Fade in' },
                { value: 'pop', label: 'Pop' },
                { value: 'slide-up', label: 'Slide up' },
                { value: 'karaoke', label: 'Karaoke (needs word timings)' },
                { value: 'active-word', label: 'Highlight the spoken word' },
                { value: 'word-by-word', label: 'One word at a time' },
              ].map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <ToggleRow
          id="highlight-keywords"
          label="Highlight keywords"
          hint="Paints the clip's key words in the highlight colour."
          checked={style.highlightKeywords}
          onChange={(v) => onChange({ highlightKeywords: v })}
        />
        <ToggleRow
          id="uppercase-keywords"
          label="Uppercase keywords"
          hint="Makes highlighted words stand out further."
          checked={style.uppercaseKeywords}
          onChange={(v) => onChange({ uppercaseKeywords: v })}
        />
      </section>
      </div>
    </div>
  );
}

function NumberSlider({
  label,
  value,
  min,
  max,
  step,
  suffix,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  format?: (v: number) => string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label className="text-xs font-normal text-muted-foreground">{label}</Label>
        <span className="text-xs font-medium tabular">
          {format ? format(value) : `${value}${suffix ?? ''}`}
        </span>
      </div>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={([next]) => onChange(next)}
        aria-label={label}
      />
    </div>
  );
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs font-normal text-muted-foreground">{label}</Label>
      <div className="flex items-center gap-2 rounded-lg border border-input px-2 py-1.5">
        <input
          type="color"
          value={normalizeHex(value)}
          onChange={(e) => onChange(e.target.value)}
          className="size-6 cursor-pointer rounded border-0 bg-transparent p-0"
          aria-label={`${label} colour`}
        />
        <span className="font-mono text-[11px] uppercase text-muted-foreground">{normalizeHex(value)}</span>
      </div>
    </div>
  );
}

function ToggleRow({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div>
        <Label htmlFor={id} className="cursor-pointer">
          {label}
        </Label>
        {hint && <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{hint}</p>}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function SegmentedControl({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <div role="radiogroup" className="inline-flex w-full rounded-lg bg-muted p-1">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="radio"
          aria-checked={value === opt.value}
          onClick={() => onChange(opt.value)}
          className={cn(
            'flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition-all',
            value === opt.value
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

/** `<input type="color">` only accepts 6-digit hex. */
function normalizeHex(value: string): string {
  let clean = (value || '#ffffff').replace('#', '');
  if (clean.length === 3) clean = clean.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) clean = 'ffffff';
  return `#${clean.toLowerCase()}`;
}
