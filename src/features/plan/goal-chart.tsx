'use client';

/**
 * Cumulative views per scenario. The chosen scenario is a filled area; the
 * other two stay as thin lines, told apart by dash as well as shade, so the
 * chart reads in greyscale and for colour-blind viewers. Campaign deadlines
 * are recessive vertical rules, labelled once per date.
 */
import { Area, Bar, CartesianGrid, ComposedChart, LabelList, Line, ReferenceLine, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { SCENARIOS, type Scenario } from './plan-data';

const config = {
  target: { label: SCENARIOS.target.label, color: 'hsl(var(--chart-1))' },
  base: { label: SCENARIOS.base.label, color: 'hsl(var(--chart-2))' },
  conservative: { label: SCENARIOS.conservative.label, color: 'hsl(var(--chart-3))' },
} satisfies ChartConfig;

const DASH: Record<Scenario, string | undefined> = { target: undefined, base: '6 4', conservative: '2 4' };
const ORDER: Scenario[] = ['conservative', 'base', 'target'];

export function compact(n: number) {
  return new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

export function GoalChart({
  data,
  active,
  deadlines,
}: {
  data: Array<{ day: string } & Record<Scenario, number>>;
  active: Scenario;
  /** dd/mm → campaign names ending that day. */
  deadlines: Array<{ day: string; names: string[] }>;
}) {
  return (
    <ChartContainer config={config} className="aspect-auto h-64 w-full">
      <ComposedChart data={data} margin={{ top: 18, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="goal-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={`var(--color-${active})`} stopOpacity={0.28} />
            <stop offset="60%" stopColor={`var(--color-${active})`} stopOpacity={0.08} />
            <stop offset="100%" stopColor={`var(--color-${active})`} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="3 3" className="stroke-border/50" />
        <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} fontSize={11} minTickGap={28} />
        <YAxis tickLine={false} axisLine={false} width={40} fontSize={11} tickFormatter={compact} />
        {deadlines.map((d) => (
          <ReferenceLine
            key={d.day}
            x={d.day}
            stroke="hsl(var(--muted-foreground))"
            strokeOpacity={0.35}
            strokeDasharray="2 3"
            label={{ value: d.names.join(' · '), position: 'top', fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
          />
        ))}
        <ChartTooltip
          cursor={{ stroke: 'hsl(var(--border))' }}
          content={<ChartTooltipContent formatter={(v, name) => `${config[name as Scenario]?.label ?? name}: ${Number(v).toLocaleString('pt-BR')} views`} />}
        />
        <ChartLegend content={<ChartLegendContent />} />
        {ORDER.map((key) =>
          key === active ? (
            <Area
              key={key}
              dataKey={key}
              type="monotone"
              stroke={`var(--color-${key})`}
              strokeWidth={2}
              strokeDasharray={DASH[key]}
              fill="url(#goal-fill)"
              activeDot={{ r: 4, strokeWidth: 2, stroke: 'hsl(var(--background))' }}
              isAnimationActive
              animationDuration={500}
            />
          ) : (
            <Line
              key={key}
              dataKey={key}
              type="monotone"
              stroke={`var(--color-${key})`}
              strokeOpacity={0.55}
              strokeWidth={1.5}
              strokeDasharray={DASH[key]}
              dot={false}
              activeDot={{ r: 3 }}
              isAnimationActive={false}
            />
          ),
        )}
      </ComposedChart>
    </ChartContainer>
  );
}

/** Views per post of each board's top 2: what a strong post is worth there. Single series, so one shade. */
export function LeadersChart({ rows }: { rows: Array<{ label: string; perPost: number; campaign: string }> }) {
  const cfg = { perPost: { label: 'Views por post', color: 'hsl(var(--chart-2))' } } satisfies ChartConfig;
  return (
    <ChartContainer config={cfg} className="aspect-auto w-full" style={{ height: Math.max(140, rows.length * 30 + 20) }}>
      <ComposedChart data={rows} layout="vertical" margin={{ top: 0, right: 44, left: 0, bottom: 0 }}>
        <XAxis type="number" hide />
        <YAxis type="category" dataKey="label" tickLine={false} axisLine={false} width={172} fontSize={11} />
        <ChartTooltip
          cursor={{ fill: 'hsl(var(--muted))', opacity: 0.5 }}
          content={<ChartTooltipContent hideIndicator formatter={(v, _n, p) => `${(p.payload as { campaign: string }).campaign}: ${Number(v).toLocaleString('pt-BR')} views/post`} />}
        />
        <Bar dataKey="perPost" fill="var(--color-perPost)" radius={[0, 4, 4, 0]} barSize={14} isAnimationActive animationDuration={500}>
          <LabelList dataKey="perPost" position="right" fontSize={11} className="fill-foreground" formatter={(v: unknown) => compact(Number(v))} />
        </Bar>
      </ComposedChart>
    </ChartContainer>
  );
}
