'use client';

/**
 * Audio controls for one clip.
 *
 * The voice processing is not audible in the browser preview — it is applied
 * by ffmpeg at render time — so the panel says so rather than letting someone
 * toggle "Enhance voice" and conclude it does nothing. The music is: the
 * preview plays it with the same dips the render applies.
 */
import { useRef, useState } from 'react';
import { AudioLines, Info, Loader2, Music, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DEFAULT_MUSIC, type MusicSettings } from '@/lib/music';
import { formatTimecode } from '@/lib/utils';
import type { MusicTrackDto } from './use-music-library';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { LOUDNESS_TARGETS, type AudioSettings, type DenoiseLevel } from '@/lib/audio-settings';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

const DENOISE_OPTIONS: Array<{ value: DenoiseLevel; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'light', label: 'Light' },
  { value: 'strong', label: 'Strong' },
];

/** Selected options read as selected in the brand colour, as elsewhere in the editor. */
const ITEM = 'h-auto flex-1 py-1.5 text-xs data-[state=on]:border-primary data-[state=on]:bg-primary/10 data-[state=on]:text-primary';

interface AudioPanelProps {
  audio: AudioSettings;
  onChange: (patch: Partial<AudioSettings>, tag?: string) => void;
  library: {
    tracks: MusicTrackDto[];
    loading: boolean;
    upload: (file: File, onProgress?: (f: number) => void) => Promise<MusicTrackDto>;
    remove: (id: string) => Promise<void>;
  };
}

export function AudioPanel({ audio, onChange, library }: AudioPanelProps) {
  return (
    <div className="space-y-5 pt-2">
      <MusicSection music={audio.music ?? null} onChange={(music, tag) => onChange({ music }, tag)} library={library} />

      <div className="flex gap-2 rounded-md bg-muted/60 p-2.5 text-xs leading-relaxed text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        The voice settings below are applied when the clip is rendered; the preview plays the original voice.
      </div>

      <Row
        id="audio-normalize"
        label="Normalize loudness"
        hint="Measured, then levelled with one fixed gain, so every clip plays at the same volume."
        checked={audio.normalize}
        onCheckedChange={(normalize) => onChange({ normalize })}
      />

      {audio.normalize && (
        <ToggleGroup
          type="single"
          variant="outline"
          value={String(audio.targetLufs)}
          onValueChange={(v) => v && onChange({ targetLufs: Number(v) })}
          className="w-full"
          aria-label="Loudness target"
        >
          {LOUDNESS_TARGETS.map((t) => (
            <ToggleGroupItem key={t.value} value={String(t.value)} className={ITEM}>
              <span className="flex flex-col leading-tight">
                {t.label.split(' (')[0]}
                <span className="text-[10px] font-normal opacity-70">{t.value} LUFS</span>
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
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
        <ToggleGroup
          type="single"
          variant="outline"
          value={audio.denoise}
          onValueChange={(v) => v && onChange({ denoise: v as DenoiseLevel })}
          className="w-full"
          aria-label="Noise reduction"
        >
          {DENOISE_OPTIONS.map((o) => (
            <ToggleGroupItem key={o.value} value={o.value} className={ITEM}>
              {o.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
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

/**
 * Music under the clip: pick a track from the library (or upload one), set
 * how loud it sits, and whether it dips while someone speaks.
 */
function MusicSection({
  music,
  onChange,
  library,
}: {
  music: MusicSettings | null;
  onChange: (music: MusicSettings | null, tag?: string) => void;
  library: AudioPanelProps['library'];
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  const track = music ? library.tracks.find((t) => t.id === music.trackId) : undefined;
  const set = (patch: Partial<MusicSettings>, tag?: string) => music && onChange({ ...music, ...patch }, tag);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(0);
    try {
      const added = await library.upload(file, (f) => setUploading(f));
      onChange({ ...DEFAULT_MUSIC, ...(music ?? {}), trackId: added.id, offsetSec: 0 });
      toast.success(`Added "${added.name}" to your music.`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setUploading(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <section className="space-y-3 rounded-lg border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <Label className="flex items-center gap-1.5 text-sm">
          <Music className="size-3.5 text-muted-foreground" />
          Music
        </Label>
        <input
          ref={fileRef}
          type="file"
          accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac"
          className="hidden"
          onChange={(e) => void onFile(e.target.files?.[0])}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-xs"
          disabled={uploading !== null}
          onClick={() => fileRef.current?.click()}
        >
          {uploading !== null ? <Loader2 className="size-3 animate-spin" /> : <Upload className="size-3" />}
          {uploading !== null ? `${Math.round(uploading * 100)}%` : 'Upload'}
        </Button>
      </div>

      <Select
        value={music?.trackId ?? 'none'}
        onValueChange={(v) =>
          v === 'none' ? onChange(null) : onChange({ ...DEFAULT_MUSIC, ...(music ?? {}), trackId: v, offsetSec: 0 })
        }
        disabled={library.loading}
      >
        <SelectTrigger aria-label="Music track" className="w-full">
          <SelectValue placeholder="No music" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">No music</SelectItem>
          {library.tracks.map((t) => (
            <SelectItem key={t.id} value={t.id}>
              {t.name} · {formatTimecode(t.durationSec, 0)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {!library.loading && !library.tracks.length && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          Upload an MP3, M4A, WAV or other audio file. Use music you have the rights to — platforms mute or take down
          clips with unlicensed tracks.
        </p>
      )}

      {music && !track && !library.loading && (
        <p className="text-xs text-destructive">That track is no longer in your library; the clip renders without it.</p>
      )}

      {music && track && (
        <div className="space-y-3">
          <MusicSlider
            id="music-volume"
            label="Volume"
            value={music.volume}
            display={`${Math.round(music.volume * 100)}%`}
            max={1}
            onChange={(volume) => set({ volume }, 'music-volume')}
          />
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5">
              <Label htmlFor="music-duck" className="text-sm">
                Lower under speech
              </Label>
              <p className="text-xs leading-relaxed text-muted-foreground">Dips while words are spoken, then comes back.</p>
            </div>
            <Switch id="music-duck" checked={music.duck} onCheckedChange={(duck) => set({ duck })} />
          </div>
          {music.duck && (
            <MusicSlider
              id="music-duck-level"
              label="Under speech"
              value={music.duckLevel}
              display={`${Math.round(music.duckLevel * 100)}% of the volume`}
              max={1}
              onChange={(duckLevel) => set({ duckLevel }, 'music-duck')}
            />
          )}
          <MusicSlider
            id="music-offset"
            label="Start the track at"
            value={music.offsetSec}
            display={formatTimecode(music.offsetSec, 0)}
            max={Math.max(1, track.durationSec - 1)}
            step={1}
            onChange={(offsetSec) => set({ offsetSec }, 'music-offset')}
          />
          <div className="flex justify-end">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs text-muted-foreground"
              onClick={async () => {
                if (!window.confirm(`Delete "${track.name}" from your music? Clips using it will render without it.`)) return;
                await library.remove(track.id).catch((e) => toast.error((e as Error).message));
                onChange(null);
              }}
            >
              <Trash2 className="size-3" />
              Delete track
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

function MusicSlider(props: {
  id: string;
  label: string;
  value: number;
  display: string;
  max: number;
  step?: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label htmlFor={props.id} className="text-sm">
          {props.label}
        </Label>
        <span className="text-xs tabular-nums text-muted-foreground">{props.display}</span>
      </div>
      <Slider
        id={props.id}
        min={0}
        max={props.max}
        step={props.step ?? 0.01}
        value={[props.value]}
        onValueChange={([v]) => props.onChange(v)}
      />
    </div>
  );
}
