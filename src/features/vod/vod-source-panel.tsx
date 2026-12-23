'use client';

/**
 * A Twitch or Kick stream: its link, and what to cut it into. Moments become
 * vertical Shorts; whole stretches become long videos, and there are far
 * fewer of those, which the choice says before anyone wonders why.
 */
import { MonitorPlay, Smartphone } from 'lucide-react';
import { Gem, Labelled, Status } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { VodMode } from '@/vod/types';
import { parseVodUrl, VOD_PLATFORM_LABELS } from '@/vod/url';

export const VOD_MODES: Array<{ value: VodMode; title: string; icon: typeof Smartphone; points: string; note: string }> = [
  { value: 'shorts', title: 'Shorts', icon: Smartphone, points: 'Em pé, de 15 a 90 s, nos momentos em que o chat explodiu.', note: 'Uns dois clipes por hora de live.' },
  { value: 'long', title: 'Vídeo longo', icon: MonitorPlay, points: 'Deitado, de 5 a 60 min: uma partida, um react, uma história.', note: 'Poucos: quase nada de uma live se sustenta sozinho.' },
];

export function VodSourcePanel({ url, onUrlChange, mode, onModeChange, onContinue }: {
  url: string;
  onUrlChange: (url: string) => void;
  mode: VodMode;
  onModeChange: (mode: VodMode) => void;
  onContinue: () => void;
}) {
  const ref = url.trim() ? parseVodUrl(url) : null;
  const invalid = url.trim().length > 8 && !ref;
  return (
    <div className="space-y-4">
      <div className="glass p-5">
        <Labelled
          label="Link da live gravada" htmlFor="vod-url"
          hint={invalid ? <span className="text-destructive">Esse link não é de uma live gravada. Abra a transmissão passada e copie o endereço: ele tem /videos/.</span>
            : ref ? <Status tone="good">{VOD_PLATFORM_LABELS[ref.platform]}</Status>
            : 'Twitch ou Kick. Só os momentos são baixados, então oito horas de live custam minutos.'}
        >
          <Input id="vod-url" value={url} onChange={(e) => onUrlChange(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ref && onContinue()} placeholder="https://www.twitch.tv/videos/…" inputMode="url" aria-invalid={invalid || undefined} />
        </Labelled>
      </div>
      <div role="radiogroup" aria-label="Cortar em" className="grid gap-3 sm:grid-cols-2">
        {VOD_MODES.map((m) => (
          <button
            key={m.value} type="button" role="radio" aria-checked={mode === m.value} onClick={() => onModeChange(m.value)}
            className={cn('glass-link p-5', mode === m.value && 'shadow-[inset_0_0_0_2px_oklch(0.74_0.15_var(--hue))]')}
          >
            <Gem icon={m.icon} />
            <span className="mt-3.5 block text-[17px] font-semibold leading-[23px]">{m.title}</span>
            <span className="mt-1 block text-[15px] leading-[21px] text-muted-foreground">{m.points}</span>
            <span className="mt-2 block text-[13px] leading-[18px] text-foreground/50">{m.note}</span>
          </button>
        ))}
      </div>
      <Button size="lg" className="w-full" onClick={onContinue} disabled={!ref}>Continuar</Button>
    </div>
  );
}
