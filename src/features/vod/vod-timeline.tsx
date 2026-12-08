'use client';

/**
 * The stream at a glance: how clip-worthy each part of the broadcast was,
 * with the stretches that became clips marked on it.
 *
 * One series on one axis at a time, picked above the chart: the verdict line
 * (every thermometer fused — chat, voice, screen, the AI watching, viewer
 * clips), chat alone, or what the AI rated while it watched. The title names
 * the series, so no legend is needed. Clips are numbered bands in the same
 * order as the clip grid.
 * Twitch chapters run underneath as a strip, so "the spike was in the
 * VALORANT part" reads off the page.
 */
import { useState } from 'react';
import Link from 'next/link';
import { Area, AreaChart, CartesianGrid, ReferenceArea, ReferenceLine, XAxis, YAxis } from 'recharts';
import { Clock, ExternalLink, MessagesSquare, MousePointerClick, Plus, Sparkles, Timer, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Progress } from '@/components/ui/progress';
import { Spinner } from '@/components/ui/spinner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { Badge } from '@/components/ui/badge';
import { formatStreamTime, streamLinkAt } from '@/vod/clock';
import { useStreamClip } from './use-stream-clip';
import { VOD_PLATFORM_LABELS } from '@/vod/url';
import type { StreamDto } from '@/vod/dto';
import { PlatformMark } from './platform-mark';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { cn } from '@/lib/utils';

export interface ClipOnStream {
  id: string;
  index: number;
  title: string;
  vodStart: number;
  vodEnd: number;
}

const CHAPTER_TONES = ['bg-muted', 'bg-muted/50'];
const ACTIVITY_TONES: Record<string, string> = {
  opening: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  closing: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  break: 'bg-muted/40 text-muted-foreground',
  game: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  react: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  chatting: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  other: 'bg-muted text-muted-foreground',
};

export function VodTimeline({
  projectId,
  stream,
  clips,
  onChanged,
}: {
  projectId: string;
  stream: StreamDto;
  clips: ClipOnStream[];
  /** A clip was added: the page reloads its clips. */
  onChanged: () => void;
}) {
  const chart = stream.chart;
  // A point picked on the chart, to make a clip at.
  const [picked, setPicked] = useState<number | null>(null);
  const streamClip = useStreamClip(projectId, () => {
    setPicked(null);
    onChanged();
  });
  const ready = stream.sections.length > 0;
  const hasChat = Boolean(chart?.chat);
  const hasWatch = Boolean(chart?.watch?.some((v) => v > 0));
  const [line, setLine] = useState<'verdict' | 'chat' | 'ai'>('verdict');
  const shown = line === 'chat' && hasChat ? 'chat' : line === 'ai' && hasWatch ? 'ai' : 'verdict';
  const series = chart ? (shown === 'chat' ? chart.chat! : shown === 'ai' ? chart.watch! : chart.hype) : [];
  const data = series.map((v, i) => ({ t: i * (chart?.binSec ?? 1), v }));
  const config = {
    v: {
      label: shown === 'chat' ? 'Messages / s' : shown === 'ai' ? 'AI interest (0-10)' : 'Clip-worthiness',
      color: 'hsl(var(--primary))',
    },
  } satisfies ChartConfig;
  const tagNear = (t: number) => {
    const span = Math.max(20, (chart?.binSec ?? 1) * 1.5);
    return chart?.tags?.find((x) => Math.abs(x.t - t) <= span)?.tag ?? null;
  };
  const found = stream.moments.length;

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 pb-3">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base">
            <PlatformMark platform={stream.platform} />
            {shown === 'chat' ? 'Chat across the stream' : shown === 'ai' ? 'What the AI saw watching' : 'Clip-worthiness across the stream'}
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
              stream.chat?.available ? (
                <>
                  <AnimatedNumber value={stream.chat.messages} countUp /> messages
                </>
              ) : stream.chat ? (
                'Unavailable'
              ) : (
                'Not read yet'
              )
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
            value={stream.chart ? <AnimatedNumber value={found} countUp /> : '—'}
          />
        </dl>

        {chart && data.length > 1 ? (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {shown === 'verdict'
                  ? 'Every thermometer fused into one line: chat, the voice (loudness, screams, laughter), the picture, the AI watching and viewer clips. Where several rise together the line jumps.'
                  : shown === 'ai'
                    ? 'How much a clipper would stop at each point, as the AI rated it while watching the stream.'
                    : 'Chat messages per second, on the stream’s clock.'}
              </p>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={shown}
                onValueChange={(v) => v && setLine(v as typeof line)}
                aria-label="Line shown"
              >
                <ToggleGroupItem value="verdict">Verdict</ToggleGroupItem>
                <ToggleGroupItem value="chat" disabled={!hasChat}>
                  Chat
                </ToggleGroupItem>
                <ToggleGroupItem value="ai" disabled={!hasWatch}>
                  AI watch
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
            <ChartContainer config={config} className={cn('aspect-auto h-44 w-full', ready && 'cursor-crosshair')}>
              <AreaChart
                data={data}
                margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
                onClick={(e) => {
                  if (!ready || streamClip.busy) return;
                  // The point under the pointer, by index into the data (the
                  // label is the axis value, which a numeric axis may not set).
                  const ev = e as { activeIndex?: number | string | null; activeLabel?: number | string } | null;
                  const index = Number(ev?.activeIndex);
                  const t = Number.isFinite(index) && data[index] ? data[index].t : Number(ev?.activeLabel);
                  if (Number.isFinite(t)) setPicked(Math.round(t));
                }}
              >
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
                {picked !== null && (
                  <ReferenceLine x={picked} stroke="hsl(var(--foreground))" strokeDasharray="4 3" ifOverflow="visible" />
                )}
                <ChartTooltip
                  cursor={{ stroke: 'hsl(var(--muted-foreground))', strokeWidth: 1 }}
                  content={
                    <ChartTooltipContent
                      labelFormatter={(_, payload) => {
                        const t = Number(payload?.[0]?.payload?.t ?? 0);
                        const clip = clips.find((c) => t >= c.vodStart - 1 && t <= c.vodEnd + 1);
                        const seen = tagNear(t);
                        return [formatStreamTime(t), clip ? `clip ${clip.index}` : null, seen ? `AI saw: ${seen}` : null]
                          .filter(Boolean)
                          .join(' · ');
                      }}
                    />
                  }
                />
                <Area dataKey="v" type="monotone" stroke="var(--color-v)" strokeWidth={2} fill="var(--color-v)" fillOpacity={0.12} isAnimationActive={false} />
              </AreaChart>
            </ChartContainer>

            {stream.activities.length > 0 && (
              <div className="ml-8 mr-2 flex h-6 overflow-hidden rounded-md text-[11px]" aria-label="Map of the live">
                {stream.activities.map((a) => (
                  <div
                    key={`${a.start}-${a.name}`}
                    className={cn('truncate border-r border-background px-1.5 font-medium leading-6', ACTIVITY_TONES[a.kind] ?? ACTIVITY_TONES.other)}
                    style={{ width: `${((a.end - a.start) / stream.durationSec) * 100}%` }}
                    title={`${a.name} · ${formatStreamTime(a.start)}–${formatStreamTime(a.end)}`}
                  >
                    {a.name}
                  </div>
                ))}
              </div>
            )}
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

        {ready && chart && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {streamClip.busy ? (
              <div className="flex w-full items-center gap-2">
                <Spinner className="size-3.5" />
                <span className="shrink-0">
                  Making a clip at {formatStreamTime(streamClip.pendingAt ?? 0)} — {streamClip.step ?? 'starting…'}
                </span>
                <Progress value={streamClip.progress} className="h-1 flex-1" />
              </div>
            ) : picked !== null ? (
              <>
                <span>
                  At <span className="font-medium tabular-nums text-foreground">{formatStreamTime(picked)}</span>
                </span>
                <Button size="sm" className="h-7 px-2.5 text-xs" onClick={() => void streamClip.request(picked)}>
                  <Plus className="size-3.5" />
                  Make a clip here
                </Button>
                <Button asChild variant="ghost" size="sm" className="h-7 px-2 text-xs">
                  <a href={streamLinkAt(stream.platform, stream.url, picked)} target="_blank" rel="noreferrer">
                    Watch on {VOD_PLATFORM_LABELS[stream.platform]} <ExternalLink className="size-3" />
                  </a>
                </Button>
                <Button variant="ghost" size="icon-sm" className="size-7" onClick={() => setPicked(null)} aria-label="Clear the picked point">
                  <X className="size-3.5" />
                </Button>
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <MousePointerClick className="size-3.5" />
                Click anywhere on the chart to make a clip of that point of the stream.
              </span>
            )}
          </div>
        )}

        {stream.moments.length > 0 && (
          <MomentList
            stream={stream}
            clips={clips}
            busy={streamClip.busy}
            pendingAt={streamClip.pendingAt}
            onMake={(m) => void streamClip.request(m.peak, m.id)}
          />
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

type MomentDto = StreamDto['moments'][number];

/**
 * Every moment the stream algorithm found, in stream order, with why — and
 * the ones that did not become clips one click from being one.
 */
function MomentList({
  stream,
  clips,
  busy,
  pendingAt,
  onMake,
}: {
  stream: StreamDto;
  clips: ClipOnStream[];
  busy: boolean;
  pendingAt: number | null;
  onMake: (m: MomentDto) => void;
}) {
  const [all, setAll] = useState(false);
  const sorted = [...stream.moments].sort((a, b) => a.peak - b.peak);
  const shown = all ? sorted : sorted.slice(0, 8);
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground">
        {stream.mode === 'long' ? 'Periods' : 'Moments'} found ({stream.moments.length})
      </p>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {shown.map((m) => {
          const clip = clips.find((c) => m.peak >= c.vodStart - 1 && m.peak <= c.vodEnd + 1);
          return (
            <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 text-xs">
              <a
                href={streamLinkAt(stream.platform, stream.url, m.start)}
                target="_blank"
                rel="noreferrer"
                className="w-16 shrink-0 font-medium tabular-nums hover:underline"
                title="Watch on the stream"
              >
                {formatStreamTime(m.peak)}
              </a>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                {m.userAdded && <Badge variant="outline">added by you</Badge>}
                {m.label && stream.mode === 'long' && <Badge variant="secondary">{m.label}</Badge>}
                {m.reasons.length ? (
                  m.reasons.map((r) => (
                    <Badge key={r} variant="secondary" className="font-normal">
                      {r}
                    </Badge>
                  ))
                ) : (
                  <span className="text-muted-foreground">picked from the stream’s activity</span>
                )}
                {m.chatSample[0] && (
                  <span className="truncate text-muted-foreground" title={m.chatSample.join(' · ')}>
                    “{m.chatSample[0]}”
                  </span>
                )}
              </div>
              {clip ? (
                <Button asChild variant="ghost" size="sm" className="h-7 px-2 text-xs">
                  <Link href={`/clips/${clip.id}`}>Clip {clip.index}</Link>
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  disabled={busy}
                  onClick={() => onMake(m)}
                >
                  {pendingAt === m.peak ? <Spinner className="size-3" /> : <Plus className="size-3" />}
                  Make a clip
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {sorted.length > 8 && (
        <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${sorted.length}`}
        </Button>
      )}
    </div>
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
  value: React.ReactNode;
  hint?: string;
}) {
  return (
    <div className="min-w-0 rounded-lg border border-border p-3">
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5" />
        {label}
      </dt>
      <dd className="mt-1 truncate font-medium tabular-nums" title={hint ?? (typeof value === 'string' ? value : undefined)}>
        {value}
      </dd>
    </div>
  );
}
