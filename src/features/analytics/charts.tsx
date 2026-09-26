'use client';

/**
 * Analytics charts, on shadcn's chart primitives (recharts underneath).
 *
 * Each chart shows one series in one hue — the brand violet, validated for
 * contrast against both themes' card surfaces — so none needs a legend: the
 * card title names the measure. Videos and clips per month are two charts,
 * not two series on one axis: their scales differ by an order of magnitude,
 * and a shared axis would flatten the smaller one into the baseline.
 */
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';

function SingleBarChart({
  data,
  xKey,
  yKey,
  label,
  className,
}: {
  data: Array<Record<string, string | number>>;
  xKey: string;
  yKey: string;
  label: string;
  className?: string;
}) {
  const config = { [yKey]: { label, color: 'hsl(var(--primary))' } } satisfies ChartConfig;
  return (
    <ChartContainer config={config} className={className}>
      <BarChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barCategoryGap="28%">
        <CartesianGrid vertical={false} strokeDasharray="3 3" className="stroke-border/60" />
        <XAxis dataKey={xKey} tickLine={false} axisLine={false} tickMargin={8} fontSize={11} />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={36} fontSize={11} />
        <ChartTooltip cursor={{ fill: 'hsl(var(--muted))', opacity: 0.5 }} content={<ChartTooltipContent hideIndicator />} />
        {/* Rounded at the data end only; the baseline end stays square. */}
        <Bar dataKey={yKey} fill={`var(--color-${yKey})`} radius={[4, 4, 0, 0]} maxBarSize={48} />
      </BarChart>
    </ChartContainer>
  );
}

export function ClipLengthChart({ buckets }: { buckets: Array<{ label: string; count: number }> }) {
  return <SingleBarChart data={buckets} xKey="label" yKey="count" label="Clips" className="aspect-auto h-56 w-full" />;
}

export function MonthlyCharts({
  history,
}: {
  history: Array<{ period: string; videosProcessed: number; clipsGenerated: number }>;
}) {
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div>
        <p className="mb-2 text-sm font-medium">Videos processed</p>
        <SingleBarChart data={history} xKey="period" yKey="videosProcessed" label="Videos" className="aspect-auto h-48 w-full" />
      </div>
      <div>
        <p className="mb-2 text-sm font-medium">Clips generated</p>
        <SingleBarChart data={history} xKey="period" yKey="clipsGenerated" label="Clips" className="aspect-auto h-48 w-full" />
      </div>
    </div>
  );
}
