'use client';

/**
 * The analysis configuration panel.
 *
 * The common choices are plain option pills — no dropdown hunting for the four
 * settings people change every time. The scoring weights live behind a
 * disclosure because they are genuinely advanced, but they are real controls:
 * they go straight into the scorer.
 */
import { useState } from 'react';
import { ChevronDown, RotateCcw, Sliders } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CAPTION_PRESETS } from '@/lib/captions/presets';
import { cn } from '@/lib/utils';
import {
  DEFAULT_SCORE_WEIGHTS,
  DURATION_PRESETS,
  SCORE_FACTORS,
  SCORE_FACTOR_LABELS,
  type ProcessingOptions,
} from '@/types';

const LANGUAGES = [
  { value: 'auto', label: 'Detect automatically' },
  { value: 'en', label: 'English' },
  { value: 'pt', label: 'Portuguese' },
  { value: 'es', label: 'Spanish' },
  { value: 'fr', label: 'French' },
  { value: 'de', label: 'German' },
  { value: 'it', label: 'Italian' },
  { value: 'nl', label: 'Dutch' },
  { value: 'ja', label: 'Japanese' },
  { value: 'ko', label: 'Korean' },
  { value: 'zh', label: 'Chinese' },
  { value: 'hi', label: 'Hindi' },
];

const FOCUS_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: 'podcast', label: 'Podcast' },
  { value: 'gameplay', label: 'Gameplay' },
  { value: 'vlog', label: 'Vlog' },
  { value: 'interview', label: 'Interview' },
  { value: 'education', label: 'Education' },
  { value: 'motivation', label: 'Motivation' },
  { value: 'entertainment', label: 'Entertainment' },
  { value: 'product', label: 'Product' },
];

const INTENSITY_OPTIONS = [
  { value: 'strict', label: 'Strict', hint: 'Fewer clips, only the strongest.' },
  { value: 'balanced', label: 'Balanced', hint: 'The default trade-off.' },
  { value: 'broad', label: 'Broad', hint: 'More clips, more variety.' },
];

export function ProcessingOptionsForm({
  value,
  onChange,
  disabled,
}: {
  value: ProcessingOptions;
  onChange: (next: ProcessingOptions) => void;
  disabled?: boolean;
}) {
  const [showAdvanced, setShowAdvanced] = useState(false);

  const set = <K extends keyof ProcessingOptions>(key: K, next: ProcessingOptions[K]) => {
    const updated = { ...value, [key]: next };
    // Keep the derived duration bounds in step with the preset.
    if (key === 'durationPreset') {
      const preset = DURATION_PRESETS[next as ProcessingOptions['durationPreset']];
      updated.minDurationSec = preset.min;
      updated.maxDurationSec = preset.max;
    }
    onChange(updated);
  };

  return (
    <Card>
      <CardHeader className="pb-4">
        <CardTitle>Analysis settings</CardTitle>
        <CardDescription>These shape how many clips you get and how they are framed.</CardDescription>
      </CardHeader>

      <CardContent className="space-y-6">
        <OptionGroup label="Number of clips" hint="Auto scales with the length of the source.">
          <PillGroup
            value={value.clipCount}
            onChange={(v) => set('clipCount', v as ProcessingOptions['clipCount'])}
            disabled={disabled}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: '3', label: '3' },
              { value: '5', label: '5' },
              { value: '10', label: '10' },
            ]}
          />
        </OptionGroup>

        <OptionGroup label="Clip duration">
          <PillGroup
            value={value.durationPreset}
            onChange={(v) => set('durationPreset', v as ProcessingOptions['durationPreset'])}
            disabled={disabled}
            options={Object.entries(DURATION_PRESETS).map(([key, preset]) => ({
              value: key,
              label: preset.label,
            }))}
          />
        </OptionGroup>

        <OptionGroup label="Aspect ratio" hint="9:16 for Shorts, Reels and TikTok.">
          <PillGroup
            value={value.aspectRatio}
            onChange={(v) => set('aspectRatio', v as ProcessingOptions['aspectRatio'])}
            disabled={disabled}
            options={[
              { value: '9:16', label: '9:16' },
              { value: '1:1', label: '1:1' },
              { value: '16:9', label: '16:9' },
            ]}
            renderIcon={(v) => <AspectIcon ratio={v} />}
          />
        </OptionGroup>

        <OptionGroup label="Selection intensity">
          <div className="grid gap-2 sm:grid-cols-3">
            {INTENSITY_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                disabled={disabled}
                onClick={() => set('intensity', opt.value as ProcessingOptions['intensity'])}
                className={cn(
                  'rounded-lg border p-3 text-left transition-all disabled:opacity-50',
                  value.intensity === opt.value
                    ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                    : 'border-border hover:border-primary/40 hover:bg-accent/40',
                )}
              >
                <span className="block text-sm font-medium">{opt.label}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{opt.hint}</span>
              </button>
            ))}
          </div>
        </OptionGroup>

        <OptionGroup label="Where clips come from">
          <div className="rounded-lg border border-border p-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs leading-relaxed text-muted-foreground">
                {value.speechActionBalance === null
                  ? 'Matched to the detected content. Gameplay leans on action, a podcast on speech.'
                  : value.speechActionBalance < 0.15
                    ? 'Clips come from what is said.'
                    : value.speechActionBalance > 0.55
                      ? 'Loud moments can become clips even with nothing said.'
                      : 'Mostly speech, with room for standout moments in the audio.'}
              </p>
              <Button
                type="button"
                variant={value.speechActionBalance === null ? 'secondary' : 'ghost'}
                size="sm"
                disabled={disabled}
                onClick={() => set('speechActionBalance', value.speechActionBalance === null ? 0.35 : null)}
              >
                {value.speechActionBalance === null ? 'Auto' : 'Use auto'}
              </Button>
            </div>

            {value.speechActionBalance !== null && (
              <div className="mt-3 space-y-2">
                <Slider
                  id="speech-action-balance"
                  aria-label="Speech versus action"
                  min={0}
                  max={1}
                  step={0.05}
                  disabled={disabled}
                  value={[value.speechActionBalance]}
                  onValueChange={([next]) => set('speechActionBalance', next)}
                />
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>More speech</span>
                  <span>More action</span>
                </div>
              </div>
            )}
          </div>
        </OptionGroup>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="language">Spoken language</Label>
            <Select value={value.language} onValueChange={(v) => set('language', v)} disabled={disabled}>
              <SelectTrigger id="language">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LANGUAGES.map((l) => (
                  <SelectItem key={l.value} value={l.value}>
                    {l.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="focus">Content focus</Label>
            <Select
              value={value.focus}
              onValueChange={(v) => set('focus', v as ProcessingOptions['focus'])}
              disabled={disabled}
            >
              <SelectTrigger id="focus">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FOCUS_OPTIONS.map((f) => (
                  <SelectItem key={f.value} value={f.value}>
                    {f.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="caption-preset">Caption style</Label>
          <Select
            value={value.captionPreset}
            onValueChange={(v) => set('captionPreset', v)}
            disabled={disabled}
          >
            <SelectTrigger id="caption-preset">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CAPTION_PRESETS.map((preset) => (
                <SelectItem key={preset.key} value={preset.key}>
                  <span className="font-medium">{preset.name}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{preset.description}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center justify-between rounded-lg border border-border p-3">
          <div className="pr-4">
            <Label htmlFor="brand-kit" className="cursor-pointer">
              Apply my brand kit
            </Label>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Uses your colours, fonts and watermark on every clip.
            </p>
          </div>
          <Switch
            id="brand-kit"
            checked={value.applyBrandKit}
            onCheckedChange={(v) => set('applyBrandKit', v)}
            disabled={disabled}
          />
        </div>

        {/* Advanced: scoring weights */}
        <div className="rounded-lg border border-border">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            aria-expanded={showAdvanced}
            className="flex w-full items-center justify-between gap-3 p-3 text-left transition-colors hover:bg-accent/40"
          >
            <span className="flex items-center gap-2.5">
              <Sliders className="size-4 text-muted-foreground" />
              <span>
                <span className="block text-sm font-medium">Scoring weights</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  Change what the scorer rewards. Defaults suit most content.
                </span>
              </span>
            </span>
            <ChevronDown className={cn('size-4 shrink-0 transition-transform', showAdvanced && 'rotate-180')} />
          </button>

          {showAdvanced && (
            <div className="space-y-4 border-t border-border p-4">
              <div className="flex justify-end">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={() => onChange({ ...value, weights: { ...DEFAULT_SCORE_WEIGHTS } })}
                >
                  <RotateCcw className="size-3.5" />
                  Reset to defaults
                </Button>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                {SCORE_FACTORS.map((factor) => (
                  <div key={factor} className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor={`w-${factor}`} className="text-xs font-normal text-muted-foreground">
                        {SCORE_FACTOR_LABELS[factor]}
                      </Label>
                      <span className="text-xs tabular font-medium">
                        {(value.weights[factor] ?? DEFAULT_SCORE_WEIGHTS[factor]).toFixed(1)}
                      </span>
                    </div>
                    <Slider
                      id={`w-${factor}`}
                      min={0}
                      max={3}
                      step={0.1}
                      disabled={disabled}
                      value={[value.weights[factor] ?? DEFAULT_SCORE_WEIGHTS[factor]]}
                      onValueChange={([next]) =>
                        onChange({ ...value, weights: { ...value.weights, [factor]: next } })
                      }
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function OptionGroup({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <Label>{label}</Label>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function PillGroup({
  value,
  onChange,
  options,
  disabled,
  renderIcon,
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  disabled?: boolean;
  renderIcon?: (value: string) => React.ReactNode;
}) {
  return (
    <div role="radiogroup" className="flex flex-wrap gap-2">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="radio"
          aria-checked={value === opt.value}
          disabled={disabled}
          onClick={() => onChange(opt.value)}
          className={cn(
            'inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-all disabled:opacity-50',
            value === opt.value
              ? 'border-primary bg-primary/10 text-primary ring-1 ring-primary/25'
              : 'border-border text-muted-foreground hover:border-primary/40 hover:bg-accent/40 hover:text-foreground',
          )}
        >
          {renderIcon?.(opt.value)}
          {opt.label}
        </button>
      ))}
    </div>
  );
}

function AspectIcon({ ratio }: { ratio: string }) {
  const dims: Record<string, { w: number; h: number }> = {
    '9:16': { w: 9, h: 14 },
    '1:1': { w: 12, h: 12 },
    '16:9': { w: 16, h: 9 },
  };
  const d = dims[ratio] ?? dims['9:16'];
  return (
    <span
      className="inline-block shrink-0 rounded-[3px] border-[1.5px] border-current"
      style={{ width: d.w, height: d.h }}
      aria-hidden
    />
  );
}
