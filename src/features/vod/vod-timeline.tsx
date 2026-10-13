'use client';

/**
 * The stream at a glance: how busy chat was across the whole broadcast, with
 * the stretches that became clips marked on it.
 *
 * One series on one axis — chat messages per second (or, without chat, the
 * activity score the algorithm ran on) — so the title names it and no legend
 * is needed. Clips are numbered bands in the same order as the clip grid.
 * Twitch chapters run underneath as a strip, so "the spike was in the
 * VALORANT part" reads off the page.
 */
import { Area, AreaChart, CartesianGrid, ReferenceArea, XAxis, YAxis } from 'recharts';
import { Clock, ExternalLink, MessagesSquare, Sparkles, Timer } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { Badge } from '@/components/ui/badge';
import { formatStreamTime } from '@/vod/clock';
import { VOD_PLATFORM_LABELS } from '@/vod/url';
import type { StreamDto } from '@/vod/dto';
import { PlatformMark } from './platform-mark';
import { cn } from '@/lib/utils';

export interface ClipOnStream {
  index: number;
  title: string;
  vodStart: number;
  vodEnd: number;
}

const CHAPTER_TONES = ['bg-muted', 'bg-muted/50'];

export function VodTimeline({ stream, clips }: { stream: StreamDto; clips: ClipOnStream[] }) {
  const chart = stream.chart;
  const hasChat = Boolean(chart?.chat);
  const series = chart ? (chart.chat ?? chart.hype) : [];
  const data = series.map((v, i) => ({ t: i * (chart?.binSec ?? 1), v }));
  const config = {
    v: { label: hasChat ? 'Messages / s' : 'Activity', color: 'hsl(var(--primary))' },
  } satisfies ChartConfig;
  const found = stream.moments.length;

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 pb-3">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base">
            <PlatformMark platform={stream.platform} />
            {hasChat ? 'Chat activity across the stream' : 'Activity across the stream'}
          </CardTitle>
          <CardDescription>
            {stream.channel ? `${stream.channel} · ` : ''}
            {VOD_PLATFORM_LABELS[stream.platform]} VOD ·{' '}
            {stream.mode === 'long' ? 'cut into long videos' : 'cut into Shorts'}
          </CardDescription>
        </div>
        <a
          href={stream.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          Open the VOD <ExternalLink className="size-3" />
        </a>
      </CardHeader>

      <CardContent className="space-y-4">
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Stat icon={Clock} label="Stream length" value={formatStreamTime(stream.durationSec)} />
          <Stat
            icon={MessagesSquare}
            label="Chat read"
            value={
              stream.chat?.available
                ? `${stream.chat.messages.toLocaleString()} messages`
                : stream.chat
                  ? 'Unavailable'
                  : 'Not read yet'
            }
            hint={stream.chat && !stream.chat.available ? (stream.chat.reason ?? undefined) : undefined}
          />
          <Stat
            icon={Timer}
            label="Chat delay"
            value={stream.lagSec === null ? '—' : `${stream.lagSec}s ${stream.lagMeasured ? '(measured)' : '(assumed)'}`}
          />
          <Stat
            icon={Sparkles}
            label={stream.mode === 'long' ? 'Periods found' : 'Moments found'}
            value={stream.chart ? String(found) : '—'}
          />
        </dl>

        {chart && data.length > 1 ? (
          <div className="space-y-1.5">
            <ChartContainer config={config} className="aspect-auto h-44 w-full">
              <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis
                  dataKey="t"
                  type="number"
                  domain={[0, stream.durationSec]}
                  tickFormatter={(t: number) => formatStreamTime(t)}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  minTickGap={48}
                  fontSize={11}
                />
                <YAxis tickLine={false} axisLine={false} width={32} fontSize={11} allowDecimals={false} />
                {clips.map((c) => (
                  <ReferenceArea
                    key={c.index}
                    x1={c.vodStart}
                    // A Short is a few seconds of an eight-hour axis: give it a
                    // visible width, the label carries the rest.
                    x2={Math.max(c.vodEnd, c.vodStart + stream.durationSec / 250)}
                    ifOverflow="visible"
                    fill="hsl(var(--primary))"
                    fillOpacity={0.18}
                    stroke="hsl(var(--primary))"
                    strokeOpacity={0.5}
                    label={{ value: String(c.index), position: 'insideTop', fontSize: 10, fill: 'hsl(var(--foreground))' }}
                  />
                ))}
                <ChartTooltip
                  cursor={{ stroke: 'hsl(var(--muted-foreground))', strokeWidth: 1 }}
                  content={
                    <ChartTooltipContent
                      labelFormatter={(_, payload) => {
                        const t = Number(payload?.[0]?.payload?.t ?? 0);
                        const clip = clips.find((c) => t >= c.vodStart - 1 && t <= c.vodEnd + 1);
                        return clip ? `${formatStreamTime(t)} · clip ${clip.index}` : formatStreamTime(t);
                      }}
                    />
                  }
                />
                <Area dataKey="v" type="monotone" stroke="var(--color-v)" strokeWidth={2} fill="var(--color-v)" fillOpacity={0.12} isAnimationActive={false} />
              </AreaChart>
            </ChartContainer>

            {stream.chapters.length > 0 && (
              <div className="ml-8 mr-2 flex h-6 overflow-hidden rounded-md text-[11px]" aria-label="Chapters">
                {stream.chapters.map((c, i) => (
                  <div
                    key={`${c.start}-${c.title}`}
                    className={cn('truncate border-r border-background px-1.5 leading-6 text-muted-foreground', CHAPTER_TONES[i % 2])}
                    style={{ width: `${((c.end - c.start) / stream.durationSec) * 100}%` }}
                    title={`${c.title} · ${formatStreamTime(c.start)}–${formatStreamTime(c.end)}`}
                  >
                    {c.title}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
            The timeline appears once the stream has been read.
          </p>
        )}

        {stream.mode === 'long' && stream.chart && (
          <p className="text-xs text-muted-foreground">
            Long videos are whole stretches — a match, a react, a story — so a stream usually gives only a few.
            {found <= 2 ? ' This one had ' + (found === 1 ? 'one' : 'two') + ' that stood on their own.' : ''}
          </p>
        )}
        {clips.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {clips.map((c) => (
              <Badge key={c.index} variant="secondary" className="max-w-full gap-1.5 font-normal">
                <span className="font-semibold tabular-nums">{c.index}</span>
                <span className="tabular-nums text-muted-foreground">{formatStreamTime(c.vodStart)}</span>
                <span className="truncate">{c.title}</span>
              </Badge>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: typeof Clock;
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="min-w-0 rounded-lg border border-border p-3">
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5" />
        {label}
      </dt>
      <dd className="mt-1 truncate font-medium tabular-nums" title={hint ?? value}>
        {value}
      </dd>
    </div>
  );
}
