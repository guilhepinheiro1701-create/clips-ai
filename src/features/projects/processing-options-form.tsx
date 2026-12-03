'use client';

/**
 * The analysis configuration panel.
 *
 * The common choices are plain option pills — no dropdown hunting for the four
 * settings people change every time. The scoring weights live behind a
 * disclosure because they are genuinely advanced, but they are real controls:
 * they go straight into the scorer.
 */
import { useEffect, useState } from 'react';
import { ChevronDown, RotateCcw, Sliders } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Field, FieldContent, FieldDescription, FieldLabel, FieldLegend, FieldSet, FieldTitle } from '@/components/ui/field';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CAPTION_PRESETS } from '@/lib/captions/presets';
import { Input } from '@/components/ui/input';
import { formatClock, parseClock } from '@/ai/instructions';
import { cn } from '@/lib/utils';
import { api } from '@/lib/client/api';
import {
  DEFAULT_SCORE_WEIGHTS,
  DURATION_PRESETS,
  LONG_DURATION_PRESETS,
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
  vodMode = null,
}: {
  value: ProcessingOptions;
  onChange: (next: ProcessingOptions) => void;
  disabled?: boolean;
  /** A stream VOD: the options that mean something different for one. */
  vodMode?: 'shorts' | 'long' | null;
}) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [presets, setPresets] = useState<Array<{ id: string; name: string; kind: string }>>([]);
  useEffect(() => {
    api
      .get<{ profiles: Array<{ id: string; name: string; kind: string }> }>('/api/learning')
      .then((r) => setPresets(r.profiles))
      .catch(() => setPresets([]));
  }, []);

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
        {presets.length > 0 && (
          <div className="space-y-2">
            <Label htmlFor="opt-preset">Learning preset</Label>
            <Select
              value={value.learningPreset ?? 'none'}
              onValueChange={(v) => set('learningPreset', v === 'none' ? null : v)}
              disabled={disabled}
            >
              <SelectTrigger id="opt-preset">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None</SelectItem>
                {presets.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              The clips you taught it under Aprendizado: its neurons weigh the scoring and its examples guide the AI.
            </p>
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="opt-instructions">What to look for</Label>
          <textarea
            id="opt-instructions"
            rows={2}
            maxLength={400}
            disabled={disabled}
            value={value.instructions ?? ''}
            onChange={(e) => set('instructions', e.target.value)}
            placeholder={
              vodMode
                ? 'Optional — e.g. "the clutch rounds and every time chat goes crazy"'
                : 'Optional — e.g. "the moments he talks about his father" or "the funniest arguments"'
            }
            className="flex w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
          />
          <p className="text-xs text-muted-foreground">
            Every AI pass reads this; without a model, clips that use its words rank higher. Leave empty for the best
            moments, whatever they are.
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="opt-vocabulary">Names and terms</Label>
          <Input
            id="opt-vocabulary"
            maxLength={400}
            disabled={disabled}
            value={value.vocabulary ?? ''}
            onChange={(e) => set('vocabulary', e.target.value)}
            placeholder="Optional — e.g. Gaules, CBLOL, Tribo, Valorant"
          />
          <p className="text-xs text-muted-foreground">
            Comma-separated. Transcription spells them this way, and titles use them.
          </p>
        </div>

        {!vodMode && <TimeframeField value={value} onChange={onChange} disabled={disabled} />}

        <OptionGroup
          label={vodMode === 'long' ? 'Number of videos' : 'Number of clips'}
          hint={
            vodMode === 'long'
              ? 'An upper limit: only stretches that held the audience are kept, often just one or two.'
              : vodMode === 'shorts'
                ? 'Auto is about two or three per hour of stream.'
                : 'Auto scales with the length of the source.'
          }
        >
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

        {vodMode === 'long' ? (
          <OptionGroup label="Video length" hint="A whole match or react usually runs 10–30 minutes.">
            <PillGroup
              value={value.longDurationPreset ?? '10-30'}
              onChange={(v) => set('longDurationPreset', v as ProcessingOptions['longDurationPreset'])}
              disabled={disabled}
              options={Object.entries(LONG_DURATION_PRESETS).map(([key, preset]) => ({ value: key, label: preset.label }))}
            />
          </OptionGroup>
        ) : (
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
        )}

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
          <RadioGroup
            value={value.intensity}
            onValueChange={(v) => set('intensity', v as ProcessingOptions['intensity'])}
            disabled={disabled}
            className="grid gap-2 sm:grid-cols-3"
          >
            {INTENSITY_OPTIONS.map((opt) => (
              <FieldLabel key={opt.value} htmlFor={`intensity-${opt.value}`} className="cursor-pointer">
                <Field orientation="horizontal" className="p-3">
                  <FieldContent>
                    <FieldTitle>{opt.label}</FieldTitle>
                    <FieldDescription className="text-xs leading-relaxed">{opt.hint}</FieldDescription>
                  </FieldContent>
                  <RadioGroupItem value={opt.value} id={`intensity-${opt.value}`} />
                </Field>
              </FieldLabel>
            ))}
          </RadioGroup>
        </OptionGroup>

        {!vodMode && (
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
        )}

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

        <div className="flex items-center justify-between rounded-lg border border-border p-3">
          <div className="pr-4">
            <Label htmlFor="opt-captions" className="cursor-pointer">
              Captions
            </Label>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Burn captions into the clips. Each clip can still turn them on or off in the editor.
            </p>
          </div>
          <Switch
            id="opt-captions"
            checked={value.captions ?? true}
            onCheckedChange={(v) => set('captions', v)}
            disabled={disabled}
          />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-border p-3">
          <div className="pr-4">
            <Label htmlFor="opt-autozoom" className="cursor-pointer">
              Auto zoom
            </Label>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Punch in on loud moments — a laugh, a scream, a big line. Each clip can still switch it off.
            </p>
          </div>
          <Switch
            id="opt-autozoom"
            checked={value.autoZoom ?? true}
            onCheckedChange={(v) => set('autoZoom', v)}
            disabled={disabled}
          />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-border p-3">
          <div className="pr-4">
            <Label htmlFor="opt-headline" className="cursor-pointer">
              Headline
            </Label>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Put each clip&apos;s hook on screen over its first seconds. It is a text overlay: move, edit or delete it in
              the editor.
            </p>
          </div>
          <Switch
            id="opt-headline"
            checked={value.headline ?? false}
            onCheckedChange={(v) => set('headline', v)}
            disabled={disabled}
          />
        </div>

        {vodMode && (
          <div className="flex items-center justify-between rounded-lg border border-border p-3">
            <div className="pr-4">
              <Label htmlFor="ai-watch" className="cursor-pointer">
                Let the AI watch the stream
              </Label>
              <p className="mt-0.5 text-xs text-muted-foreground">
                A model that can see scrubs the whole VOD like a clipper and flags what is on screen — kills,
                deaths, victory screens, the streamer losing it. One more thermometer beside chat and voice. Needs a
                vision model; costs one AI call per few minutes of stream.
              </p>
            </div>
            <Switch
              id="ai-watch"
              checked={value.aiWatch ?? true}
              onCheckedChange={(v) => set('aiWatch', v)}
              disabled={disabled}
            />
          </div>
        )}

        {/* Advanced: scoring weights */}
        <Collapsible open={showAdvanced} onOpenChange={setShowAdvanced} className="rounded-lg border border-border">
          <CollapsibleTrigger className="flex w-full items-center justify-between gap-3 rounded-lg p-3 text-left transition-colors hover:bg-accent/40">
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
          </CollapsibleTrigger>

          <CollapsibleContent>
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
          </CollapsibleContent>
        </Collapsible>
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
    <FieldSet className="gap-2">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <FieldLegend variant="label" className="mb-0">
          {label}
        </FieldLegend>
        {hint && <FieldDescription className="text-xs">{hint}</FieldDescription>}
      </div>
      {children}
    </FieldSet>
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
    <ToggleGroup
      type="single"
      variant="outline"
      spacing={2}
      value={value}
      // A single toggle group lets the active item be switched off; an option
      // always has a value, so that click is ignored.
      onValueChange={(next) => next && onChange(next)}
      disabled={disabled}
      className="flex-wrap justify-start"
    >
      {options.map((opt) => (
        <ToggleGroupItem
          key={opt.value}
          value={opt.value}
          className="h-9 gap-2 px-3.5 data-[state=on]:border-primary data-[state=on]:bg-primary/10 data-[state=on]:text-primary"
        >
          {renderIcon?.(opt.value)}
          {opt.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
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

/**
 * Only part of the video: from / to, as mm:ss or h:mm:ss. Typed freely and
 * read when the field is left, so "1:3" on the way to "1:30" is not rejected.
 */
function TimeframeField({
  value,
  onChange,
  disabled,
}: {
  value: ProcessingOptions;
  onChange: (next: ProcessingOptions) => void;
  disabled?: boolean;
}) {
  const shown = (sec: number | null | undefined) => (typeof sec === 'number' ? formatClock(sec) : '');
  const [from, setFrom] = useState(shown(value.rangeStartSec));
  const [to, setTo] = useState(shown(value.rangeEndSec));
  const commit = (key: 'rangeStartSec' | 'rangeEndSec', text: string, reset: (t: string) => void) => {
    const sec = parseClock(text);
    reset(sec === null ? '' : formatClock(sec));
    onChange({ ...value, [key]: sec });
  };
  const bad =
    typeof value.rangeStartSec === 'number' && typeof value.rangeEndSec === 'number' && value.rangeEndSec <= value.rangeStartSec + 5;
  return (
    <div className="space-y-2">
      <Label>Timeframe</Label>
      <div className="flex items-center gap-2">
        <Input
          aria-label="Start at"
          className="w-28 tabular-nums"
          placeholder="0:00"
          inputMode="numeric"
          disabled={disabled}
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          onBlur={() => commit('rangeStartSec', from, setFrom)}
        />
        <span className="text-sm text-muted-foreground">to</span>
        <Input
          aria-label="End at"
          className="w-28 tabular-nums"
          placeholder="end"
          inputMode="numeric"
          disabled={disabled}
          value={to}
          onChange={(e) => setTo(e.target.value)}
          onBlur={() => commit('rangeEndSec', to, setTo)}
        />
      </div>
      <p className={cn('text-xs', bad ? 'text-destructive' : 'text-muted-foreground')}>
        {bad
          ? 'The end must be at least 5 seconds after the start; the whole video is used until it is.'
          : 'Optional. Only this part is transcribed and clipped — quicker on a long video. Empty means the whole video.'}
      </p>
    </div>
  );
}
