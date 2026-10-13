'use client';

/**
 * The live-stream VOD source: a Twitch or Kick link, and what to cut it into.
 *
 * Two outputs, because a stream holds two different kinds of content:
 * single moments (a play, a joke, a fail) that become vertical Shorts, and
 * whole stretches (a match, a react, a story) that stand as long videos. The
 * second finds far fewer — that is the nature of it, and the panel says so
 * before anyone wonders why an eight-hour stream gave two videos.
 */
import { Clapperboard, MessagesSquare, MonitorPlay, Smartphone } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from '@/components/ui/field';
import { Button } from '@/components/ui/button';
import { parseVodUrl, VOD_PLATFORM_LABELS } from '@/vod/url';
import type { VodMode } from '@/vod/types';
import { PlatformMark } from './platform-mark';

export const VOD_MODES: Array<{ value: VodMode; title: string; icon: typeof Smartphone; points: string[]; note: string }> = [
  {
    value: 'shorts',
    title: 'Shorts',
    icon: Smartphone,
    points: ['Vertical 9:16, 15–90 s', 'The moments chat exploded over', 'Facecam split layout for gameplay'],
    note: 'A couple of clips per hour of stream.',
  },
  {
    value: 'long',
    title: 'Long video',
    icon: MonitorPlay,
    points: ['Horizontal 16:9, 5–60 min', 'Whole stretches: a match, a react, a story', 'Dead air and "be right back" left out'],
    note: 'Expect only a few — most of a stream does not stand on its own as a video.',
  },
];

export function VodSourcePanel({
  url,
  onUrlChange,
  mode,
  onModeChange,
  onContinue,
}: {
  url: string;
  onUrlChange: (url: string) => void;
  mode: VodMode;
  onModeChange: (mode: VodMode) => void;
  onContinue: () => void;
}) {
  const ref = url.trim() ? parseVodUrl(url) : null;
  const invalid = url.trim().length > 8 && !ref;

  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <Label htmlFor="vod-url">Twitch or Kick VOD link</Label>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Input
              id="vod-url"
              value={url}
              onChange={(e) => onUrlChange(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && ref && onContinue()}
              placeholder="https://www.twitch.tv/videos/… or https://kick.com/channel/videos/…"
              inputMode="url"
              aria-invalid={invalid || undefined}
              className={ref ? 'pr-24' : undefined}
            />
            {ref && (
              <Badge variant="secondary" className="absolute right-2 top-1/2 -translate-y-1/2 gap-1.5">
                <PlatformMark platform={ref.platform} className="size-4" />
                {VOD_PLATFORM_LABELS[ref.platform]}
              </Badge>
            )}
          </div>
          <Button onClick={onContinue} disabled={!ref}>
            Continue
          </Button>
        </div>
        {invalid && (
          <p className="text-xs text-destructive">
            That is not a VOD link. Open the past broadcast and copy its address — it has /videos/ in it.
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label>Cut it into</Label>
        <RadioGroup value={mode} onValueChange={(v) => onModeChange(v as VodMode)} className="grid gap-3 sm:grid-cols-2">
          {VOD_MODES.map((m) => (
            <FieldLabel key={m.value} htmlFor={`vod-mode-${m.value}`} className="cursor-pointer">
              <Field orientation="horizontal" className="items-start p-4">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <m.icon className="size-4" />
                </span>
                <FieldContent>
                  <FieldTitle>{m.title}</FieldTitle>
                  <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                    {m.points.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                  <FieldDescription className="mt-2 text-xs">{m.note}</FieldDescription>
                </FieldContent>
                <RadioGroupItem value={m.value} id={`vod-mode-${m.value}`} />
              </Field>
            </FieldLabel>
          ))}
        </RadioGroup>
      </div>

      <div className="grid gap-2 rounded-lg border border-border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground sm:grid-cols-2">
        <p className="flex gap-2">
          <MessagesSquare className="mt-0.5 size-3.5 shrink-0" />
          The chat replay is read to find what the audience reacted to — laughter, hype, &ldquo;clip it&rdquo; — lined
          up with the stream by measuring chat&rsquo;s delay.
        </p>
        <p className="flex gap-2">
          <Clapperboard className="mt-0.5 size-3.5 shrink-0" />
          Only the moments are downloaded in full quality, so an eight-hour VOD costs minutes, not gigabytes.
        </p>
      </div>
    </div>
  );
}
