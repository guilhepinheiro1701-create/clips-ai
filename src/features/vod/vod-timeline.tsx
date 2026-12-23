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
import { ExternalLink, Plus, X } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ReferenceArea, ReferenceLine, XAxis, YAxis } from 'recharts';
import { Figure, Panel, Segments } from '@/components/glass';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { Button } from '@/components/ui/button';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { Progress } from '@/components/ui/progress';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';
import { reasonWord } from '@/lib/words';
import { formatStreamTime, streamLinkAt } from '@/vod/clock';
import type { StreamDto } from '@/vod/dto';
import { VOD_PLATFORM_LABELS } from '@/vod/url';
import { useStreamClip } from './use-stream-clip';

export interface ClipOnStream {
  id: string;
  index: number;
  title: string;
  vodStart: number;
  vodEnd: number;
}

const ACTIVITY: Record<string, string> = {
  opening: 'bg-[oklch(0.74_0.12_235/0.22)] text-[oklch(0.86_0.08_235)]',
  closing: 'bg-[oklch(0.74_0.12_235/0.22)] text-[oklch(0.86_0.08_235)]',
  game: 'bg-[oklch(0.74_0.13_155/0.22)] text-[oklch(0.86_0.09_155)]',
  react: 'bg-[oklch(0.74_0.13_75/0.22)] text-[oklch(0.86_0.09_75)]',
  chatting: 'bg-[oklch(0.74_0.13_300/0.22)] text-[oklch(0.86_0.09_300)]',
};

const LIT = 'oklch(0.74 0.15 var(--hue))';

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
      label: shown === 'chat' ? 'Mensagens por segundo' : shown === 'ai' ? 'Interesse da IA, 0 a 10' : 'Vale um clipe',
      color: LIT,
    },
  } satisfies ChartConfig;
  const tagNear = (t: number) => {
    const span = Math.max(20, (chart?.binSec ?? 1) * 1.5);
    return chart?.tags?.find((x) => Math.abs(x.t - t) <= span)?.tag ?? null;
  };
  const found = stream.moments.length;

  const chat = stream.chat;

  return (
    <Panel
      title={`Live${stream.channel ? ` de ${stream.channel}` : ''} na ${VOD_PLATFORM_LABELS[stream.platform]}`}
      trailing={<Button asChild variant="ghost" size="sm"><a href={stream.url} target="_blank" rel="noreferrer">Abrir a live <ExternalLink /></a></Button>}
      className="space-y-6"
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
        <Figure value={formatStreamTime(stream.durationSec)} label="de live" />
        <Figure
          value={chat?.available ? <AnimatedNumber value={chat.messages} countUp /> : '—'}
          label={chat?.available ? 'mensagens no chat' : chat ? 'chat indisponível' : 'chat ainda não lido'}
          hint={chat && !chat.available ? chat.reason : undefined}
        />
        <Figure value={stream.lagSec === null ? '—' : `${stream.lagSec} s`} label="de atraso do chat" hint={stream.lagSec === null ? undefined : stream.lagMeasured ? 'medido' : 'estimado'} />
        <Figure value={stream.chart ? <AnimatedNumber value={found} countUp /> : '—'} label={stream.mode === 'long' ? 'trechos achados' : 'momentos achados'} />
      </div>

      {chart && data.length > 1 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-xl text-[13px] leading-[18px] text-muted-foreground">
              {shown === 'verdict'
                ? 'Quanto cada ponto da live vale um clipe: chat, voz, tela, a IA assistindo e clipes de quem assistiu, juntos numa linha.'
                : shown === 'ai' ? 'Quanto a IA pararia para clipar em cada ponto, enquanto assistia.' : 'Mensagens do chat por segundo, no relógio da live.'}
            </p>
            <Segments
              small label="Linha do gráfico" value={shown} onChange={setLine}
              options={[{ value: 'verdict', label: 'Tudo junto' }, ...(hasChat ? [{ value: 'chat' as const, label: 'Chat' }] : []), ...(hasWatch ? [{ value: 'ai' as const, label: 'IA assistindo' }] : [])]}
            />
          </div>
          <ChartContainer config={config} className={cn('aspect-auto h-48 w-full', ready && 'cursor-crosshair')}>
            <AreaChart
              data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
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
              <CartesianGrid vertical={false} />
              <XAxis dataKey="t" type="number" domain={[0, stream.durationSec]} tickFormatter={(t: number) => formatStreamTime(t)} tickLine={false} axisLine={false} tickMargin={8} minTickGap={48} fontSize={12} />
              <YAxis tickLine={false} axisLine={false} width={32} fontSize={12} allowDecimals={false} />
              {clips.map((c) => (
                <ReferenceArea
                  key={c.index} x1={c.vodStart}
                  // A Short is a few seconds of an eight-hour axis: give it a visible width.
                  x2={Math.max(c.vodEnd, c.vodStart + stream.durationSec / 250)}
                  ifOverflow="visible" fill="white" fillOpacity={0.16} stroke="white" strokeOpacity={0.4}
                  label={{ value: String(c.index), position: 'insideTop', fontSize: 11, fill: 'white' }}
                />
              ))}
              {picked !== null && <ReferenceLine x={picked} stroke="white" strokeDasharray="4 3" ifOverflow="visible" />}
              <ChartTooltip
                cursor={{ stroke: 'rgb(255 255 255 / .4)', strokeWidth: 1 }}
                content={
                  <ChartTooltipContent
                    labelFormatter={(_, payload) => {
                      const t = Number(payload?.[0]?.payload?.t ?? 0);
                      const clip = clips.find((c) => t >= c.vodStart - 1 && t <= c.vodEnd + 1);
                      const seen = tagNear(t);
                      return [formatStreamTime(t), clip ? `clipe ${clip.index}` : null, seen ? `a IA viu: ${seen}` : null].filter(Boolean).join(' · ');
                    }}
                  />
                }
              />
              <Area dataKey="v" type="monotone" stroke="var(--color-v)" strokeWidth={2} fill="var(--color-v)" fillOpacity={0.14} isAnimationActive={false} />
            </AreaChart>
          </ChartContainer>
          {stream.activities.length > 0 && <Strip label="Mapa da live" total={stream.durationSec} parts={stream.activities.map((a) => ({ ...a, className: ACTIVITY[a.kind] }))} />}
          {stream.chapters.length > 0 && <Strip label="Capítulos" total={stream.durationSec} parts={stream.chapters.map((c) => ({ ...c, name: c.title }))} />}
        </div>
      ) : (
        <p className="text-[15px] text-muted-foreground">O gráfico aparece quando a live tiver sido lida.</p>
      )}

      {ready && chart && (
        <div className="flex min-h-9 flex-wrap items-center gap-2 text-[15px] text-muted-foreground">
          {streamClip.busy ? (
            <div className="flex w-full items-center gap-3">
              <Spinner className="size-4" />
              <span className="shrink-0">Clipando em {formatStreamTime(streamClip.pendingAt ?? 0)}{streamClip.step ? `: ${streamClip.step}` : ''}</span>
              <Progress value={streamClip.progress} className="h-1 flex-1" />
            </div>
          ) : picked !== null ? (
            <>
              <span className="mr-1 font-medium tabular-nums text-foreground">{formatStreamTime(picked)}</span>
              <Button size="sm" onClick={() => void streamClip.request(picked)}><Plus /> Clipar aqui</Button>
              <Button asChild variant="ghost" size="sm"><a href={streamLinkAt(stream.platform, stream.url, picked)} target="_blank" rel="noreferrer">Ver na {VOD_PLATFORM_LABELS[stream.platform]} <ExternalLink /></a></Button>
              <Button variant="ghost" size="icon-sm" onClick={() => setPicked(null)} aria-label="Limpar o ponto"><X /></Button>
            </>
          ) : (
            'Toque no gráfico para clipar aquele ponto da live.'
          )}
        </div>
      )}

      {stream.moments.length > 0 && (
        <MomentList stream={stream} clips={clips} busy={streamClip.busy} pendingAt={streamClip.pendingAt} onMake={(m) => void streamClip.request(m.peak, m.id)} />
      )}
      {stream.mode === 'long' && stream.chart && <p className="text-[13px] text-muted-foreground">Vídeos longos são trechos inteiros, uma partida, um react, uma história. Uma live costuma dar poucos.</p>}
    </Panel>
  );
}

/** What the stream was doing, on the chart's own axis. */
function Strip({ label, total, parts }: { label: string; total: number; parts: Array<{ start: number; end: number; name: string; className?: string }> }) {
  return (
    <div className="ml-8 mr-2 flex h-7 gap-0.5 overflow-hidden rounded-lg text-[12px]" aria-label={label}>
      {parts.map((p) => (
        <div key={`${p.start}-${p.name}`} className={cn('truncate px-2 font-medium leading-7', p.className ?? 'bg-foreground/[0.07] text-muted-foreground')} style={{ width: `${((p.end - p.start) / total) * 100}%` }} title={`${p.name}, ${formatStreamTime(p.start)} a ${formatStreamTime(p.end)}`}>
          {p.name}
        </div>
      ))}
    </div>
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
    <div>
      <p className="mb-1 text-[15px] font-medium text-muted-foreground">{stream.mode === 'long' ? 'Trechos achados' : 'Momentos achados'}</p>
      <ul>
        {shown.map((m) => {
          const clip = clips.find((c) => m.peak >= c.vodStart - 1 && m.peak <= c.vodEnd + 1);
          const why = m.reasons.length ? m.reasons.map(reasonWord).join(', ') : 'movimento da live';
          return (
            <li key={m.id} className="flex items-center gap-3 border-b border-border py-2.5 last:border-0">
              <a href={streamLinkAt(stream.platform, stream.url, m.start)} target="_blank" rel="noreferrer" className="w-[68px] shrink-0 text-[15px] font-medium tabular-nums hover:underline" title="Ver na live">{formatStreamTime(m.peak)}</a>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] leading-[21px]" title={why}>{m.userAdded ? 'Adicionado por você, ' : ''}{m.label && stream.mode === 'long' ? `${m.label}: ` : ''}{why}</p>
                {m.chatSample[0] && <p className="truncate text-[13px] leading-[18px] text-foreground/50" title={m.chatSample.join(' · ')}>“{m.chatSample[0]}”</p>}
              </div>
              {clip ? (
                <Button asChild variant="ghost" size="sm"><Link href={`/clips/${clip.id}`}>Clipe {clip.index}</Link></Button>
              ) : (
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => onMake(m)}>{pendingAt === m.peak ? <Spinner className="size-4" /> : <Plus />} Clipar</Button>
              )}
            </li>
          );
        })}
      </ul>
      {sorted.length > 8 && <Button variant="ghost" size="sm" className="mt-2" onClick={() => setAll((v) => !v)}>{all ? 'Mostrar menos' : `Mostrar os ${sorted.length}`}</Button>}
    </div>
  );
}
