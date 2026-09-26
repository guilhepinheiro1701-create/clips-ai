'use client';

/**
 * Audio controls for one clip.
 *
 * None of this is audible in the browser preview — it is applied by ffmpeg at
 * render time — so the panel says so rather than letting someone toggle
 * "Enhance voice" and conclude it does nothing.
 */
import { AudioLines, Info } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { LOUDNESS_TARGETS, type AudioSettings, type DenoiseLevel } from '@/lib/audio-settings';
import { cn } from '@/lib/utils';

const DENOISE_OPTIONS: Array<{ value: DenoiseLevel; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'light', label: 'Light' },
  { value: 'strong', label: 'Strong' },
];

interface AudioPanelProps {
  audio: AudioSettings;
  onChange: (patch: Partial<AudioSettings>, tag?: string) => void;
}

export function AudioPanel({ audio, onChange }: AudioPanelProps) {
  return (
    <div className="space-y-5 pt-2">
      <div className="flex gap-2 rounded-md bg-muted/60 p-2.5 text-xs leading-relaxed text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        Applied when the clip is rendered. The preview plays the original audio.
      </div>

      <Row
        id="audio-normalize"
        label="Normalize loudness"
        hint="Measured, then levelled with one fixed gain, so every clip plays at the same volume."
        checked={audio.normalize}
        onCheckedChange={(normalize) => onChange({ normalize })}
      />

      {audio.normalize && (
        <div className="grid grid-cols-3 gap-1.5">
          {LOUDNESS_TARGETS.map((t) => (
            <button
              key={t.value}
              type="button"
              onClick={() => onChange({ targetLufs: t.value })}
              className={cn(
                'rounded-md border px-2 py-1.5 text-xs transition-colors',
                audio.targetLufs === t.value
                  ? 'border-primary bg-primary/5 font-medium'
                  : 'border-border text-muted-foreground hover:border-primary/40',
              )}
            >
              {t.label.split(' (')[0]}
              <span className="block text-[10px] opacity-70">{t.value} LUFS</span>
            </button>
          ))}
        </div>
      )}

      <Row
        id="audio-enhance"
        label="Enhance voice"
        hint="Cuts rumble and boxiness, lifts clarity, and evens out quiet and loud words."
        checked={audio.enhanceVoice}
        onCheckedChange={(enhanceVoice) => onChange({ enhanceVoice })}
      />

      <div className="space-y-2">
        <Label className="text-sm">Noise reduction</Label>
        <div className="grid grid-cols-3 gap-1.5">
          {DENOISE_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => onChange({ denoise: o.value })}
              className={cn(
                'rounded-md border px-2 py-1.5 text-xs transition-colors',
                audio.denoise === o.value
                  ? 'border-primary bg-primary/5 font-medium'
                  : 'border-border text-muted-foreground hover:border-primary/40',
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          For hiss and room noise under speech. Leave it off for music or game audio, which it smears.
        </p>
      </div>

      <FadeSlider
        id="audio-fade-in"
        label="Fade in"
        value={audio.fadeInSec}
        onChange={(fadeInSec) => onChange({ fadeInSec }, 'fade-in')}
      />
      <FadeSlider
        id="audio-fade-out"
        label="Fade out"
        value={audio.fadeOutSec}
        onChange={(fadeOutSec) => onChange({ fadeOutSec }, 'fade-out')}
      />
    </div>
  );
}

function Row(props: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="space-y-0.5">
        <Label htmlFor={props.id} className="flex items-center gap-1.5 text-sm">
          {props.id === 'audio-normalize' && <AudioLines className="size-3.5 text-muted-foreground" />}
          {props.label}
        </Label>
        <p className="text-xs leading-relaxed text-muted-foreground">{props.hint}</p>
      </div>
      <Switch id={props.id} checked={props.checked} onCheckedChange={props.onCheckedChange} />
    </div>
  );
}

function FadeSlider(props: { id: string; label: string; value: number; onChange: (v: number) => void }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label htmlFor={props.id} className="text-sm">
          {props.label}
        </Label>
        <span className="text-xs tabular-nums text-muted-foreground">{props.value.toFixed(2)}s</span>
      </div>
      <Slider
        id={props.id}
        min={0}
        max={2}
        step={0.05}
        value={[props.value]}
        onValueChange={([v]) => props.onChange(v)}
      />
    </div>
  );
}
