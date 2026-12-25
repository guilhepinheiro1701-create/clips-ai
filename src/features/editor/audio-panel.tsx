'use client';

/**
 * A clip's sound: the music under it, and what is done to the voice.
 *
 * The voice is treated by ffmpeg when the clip renders, not in the browser,
 * and the panel says so. The music does play here, with the render's dips.
 */
import { useRef, useState } from 'react';
import { Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { Panel, Segments } from '@/components/glass';
import { Choice, Slide, Toggle } from '@/components/glass/controls';
import { Button } from '@/components/ui/button';
import { LOUDNESS_TARGETS, type AudioSettings } from '@/lib/audio-settings';
import { describeError } from '@/lib/client/api';
import { DEFAULT_MUSIC, type MusicSettings } from '@/lib/music';
import { AUTO_MUSIC, MOOD_KEYS, MOODS, type Mood } from '@/lib/music-moods';
import { formatTimecode } from '@/lib/utils';
import type { MusicTrackDto } from './use-music-library';

interface Library {
  tracks: MusicTrackDto[];
  loading: boolean;
  upload: (file: File, onProgress?: (f: number) => void) => Promise<MusicTrackDto>;
  remove: (id: string) => Promise<void>;
}
const pct = (v: number) => `${Math.round(v * 100)}%`;
const sec = (v: number) => `${v.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} s`;
const TARGETS: Record<number, string> = { [-14]: 'Redes', [-16]: 'Podcast', [-11]: 'Alto' };

export function AudioPanel({ audio, onChange, library }: { audio: AudioSettings; onChange: (patch: Partial<AudioSettings>, tag?: string) => void; library: Library }) {
  return (
    <>
      <MusicPanel music={audio.music ?? null} onChange={(music, tag) => onChange({ music }, tag)} library={library} />
      <Panel title="Voz" className="space-y-3 px-5 py-3">
        <p className="text-[13px] leading-[18px] text-muted-foreground">Vale no vídeo final. A prévia toca a voz original.</p>
        <Toggle title="Volume igual em todo clipe" checked={audio.normalize} onChange={(normalize) => onChange({ normalize })} />
        {audio.normalize && <Segments small label="Volume final" className="sm:w-full [&>button]:flex-1" value={String(audio.targetLufs)} onChange={(v) => onChange({ targetLufs: Number(v) })} options={LOUDNESS_TARGETS.map((t) => ({ value: String(t.value), label: TARGETS[t.value] ?? t.label }))} />}
        <Toggle title="Melhorar a voz" detail="Tira o grave abafado e equilibra falas altas e baixas." checked={audio.enhanceVoice} onChange={(enhanceVoice) => onChange({ enhanceVoice })} />
        <div className="space-y-2.5 pt-1">
          <p className="text-[15px] font-medium leading-[21px]">Tirar ruído</p>
          <Segments small label="Tirar ruído" className="sm:w-full [&>button]:flex-1" value={audio.denoise} onChange={(denoise) => onChange({ denoise })} options={[{ value: 'off', label: 'Não' }, { value: 'light', label: 'Leve' }, { value: 'strong', label: 'Forte' }]} />
          <p className="text-[13px] leading-[18px] text-muted-foreground">Bom para chiado. Com jogo ou música no fundo, deixe em Não.</p>
        </div>
        <Slide className="pt-2" label="Entrar aos poucos" value={audio.fadeInSec} min={0} max={2} step={0.05} format={sec} onChange={(fadeInSec) => onChange({ fadeInSec }, 'fade-in')} />
        <Slide className="py-2" label="Sair aos poucos" value={audio.fadeOutSec} min={0} max={2} step={0.05} format={sec} onChange={(fadeOutSec) => onChange({ fadeOutSec }, 'fade-out')} />
      </Panel>
    </>
  );
}

function MusicPanel({ music, onChange, library }: { music: MusicSettings | null; onChange: (music: MusicSettings | null, tag?: string) => void; library: Library }) {
  const file = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const track = music ? library.tracks.find((t) => t.id === music.trackId) : undefined;
  const set = (patch: Partial<MusicSettings>, tag?: string) => music && onChange({ ...music, ...patch }, tag);
  const pick = (trackId: string) => onChange({ ...DEFAULT_MUSIC, ...(music ?? {}), trackId, offsetSec: 0 });
  const [mood, setMood] = useState<Mood | null>(null);
  const moods = MOOD_KEYS.filter((m) => library.tracks.some((t) => t.moods.includes(m)));
  // The track on the clip stays in the list whatever the mood.
  const shown = library.tracks.filter((t) => !mood || t.moods.includes(mood) || t.id === music?.trackId);
  /** A mood puts its first track on the clip; pressed again, the next one, to hear them in turn. */
  const choose = (m: Mood) => {
    const fits = library.tracks.filter((t) => t.moods.includes(m));
    const next = fits[(fits.findIndex((t) => t.id === music?.trackId) + 1) % fits.length]!;
    setMood(m);
    onChange({ ...AUTO_MUSIC, ...(music ?? {}), trackId: next.id, offsetSec: 0 });
  };
  const send = async (f: File) => {
    setSending(0);
    try {
      pick((await library.upload(f, setSending)).id);
    } catch (err) {
      toast.error('A música não foi enviada', { description: describeError(err).message });
    } finally {
      setSending(null);
    }
  };
  return (
    <Panel
      title="Música" className="space-y-5"
      trailing={<Button size="sm" variant="ghost" loading={sending !== null} onClick={() => file.current?.click()}>{sending === null && <Upload />}{sending === null ? 'Enviar' : pct(sending)}</Button>}
    >
      {moods.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Clima da música">
          {moods.map((m) => <Button key={m} size="sm" variant={m === mood ? 'default' : 'secondary'} aria-pressed={m === mood} onClick={() => choose(m)}>{MOODS[m].label}</Button>)}
        </div>
      )}
      <Choice
        label="Música" value={music && track ? music.trackId : 'none'} disabled={library.loading} onChange={(v) => (v === 'none' ? onChange(null) : pick(v))}
        options={[{ value: 'none', label: 'Sem música' }, ...shown.map((t) => ({ value: t.id, label: `${t.name} · ${formatTimecode(t.durationSec, 0)}` }))]}
      />
      {!music && !library.loading && !library.tracks.length && <p className="text-[13px] leading-[18px] text-muted-foreground">Envie uma música que você pode usar. As redes calam ou derrubam vídeos com música sem licença.</p>}
      {music && !track && !library.loading && <p className="text-[13px] leading-[18px] text-muted-foreground">Este clipe usa um som que não está nas suas músicas. Escolha outra para trocar.</p>}
      {music && track && (
        <>
          <Slide label="Volume" value={music.volume} min={0} max={1} step={0.01} format={pct} onChange={(volume) => set({ volume }, 'music-volume')} />
          <Toggle title="Abaixar quando alguém fala" checked={music.duck} onChange={(duck) => set({ duck })} />
          {music.duck && <Slide label="Volume durante a fala" value={music.duckLevel} min={0} max={1} step={0.01} format={pct} onChange={(duckLevel) => set({ duckLevel }, 'music-duck')} />}
          <Slide label="Começar a música em" value={music.offsetSec} min={0} max={Math.max(1, track.durationSec - 1)} format={(v) => formatTimecode(v, 0)} onChange={(offsetSec) => set({ offsetSec }, 'music-offset')} />
          {track.credit && <p className="text-[13px] leading-[18px] text-muted-foreground">O crédito desta música entra sozinho na legenda do post: {track.credit}</p>}
          <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setAsking(true)}><Trash2 /> Apagar a música</Button>
          <ConfirmDialog
            open={asking} onOpenChange={setAsking} title={`Apagar “${track.name}”?`} description="Os clipes que usam esta música saem sem ela." confirmLabel="Apagar" destructive
            onConfirm={() => { setAsking(false); void library.remove(track.id).then(() => onChange(null), (err) => toast.error(describeError(err).message)); }}
          />
        </>
      )}
      <input ref={file} type="file" accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void send(f); }} />
    </Panel>
  );
}
