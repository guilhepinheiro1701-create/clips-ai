'use client';

/**
 * Why this clip was chosen.
 *
 * The same numbers the scorer produced, presented so the user can judge the
 * recommendation rather than take it on faith.
 */
import { ScoreRing } from '@/features/projects/score-ring';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/common/empty-state';
import { SCORE_FACTORS, SCORE_FACTOR_LABELS, STREAM_SCORE_FACTORS, factorLabel, type ScoreBreakdown, type ScoreFactor } from '@/types';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { cn } from '@/lib/utils';
import { MomentKindExplainer } from '@/features/projects/moment-guide';

export function ScorePanel({ score, reason, kind }: { score: ScoreBreakdown | null; reason: string; kind?: string | null }) {
  if (!score) {
    return (
      <EmptyState
        title="Not scored"
        description="This clip was created manually, so it has no analysis score."
        className="py-10"
      />
    );
  }

  const streamFactors = STREAM_SCORE_FACTORS.filter((f) => typeof score.factors[f] === 'number').map((factor) => ({
    factor: factor as string,
    label: factorLabel(factor),
    value: score.factors[factor] ?? 0,
    weight: 1,
  }));
  const factors = [
    ...streamFactors,
    ...SCORE_FACTORS.map((factor) => ({
      factor: factor as string,
      label: SCORE_FACTOR_LABELS[factor],
      value: score.factors[factor] ?? 0,
      weight: score.weights[factor] ?? 1,
    })),
  ].sort((a, b) => b.value * b.weight - a.value * a.weight);

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4">
        <ScoreRing score={score.total} size={64} strokeWidth={5} />
        <div className="min-w-0">
          <p className="text-sm font-semibold">Virality score</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{reason}</p>
        </div>
      </div>

      <MomentKindExplainer kind={kind} />

      {score.highlights.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {score.highlights.map((highlight) => (
            <Badge key={highlight} variant="secondary">
              {highlight}
            </Badge>
          ))}
        </div>
      )}

      <div className="space-y-2.5">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Signal breakdown
        </p>

        {factors.map(({ factor, label, value, weight }) => (
          <FactorBar key={factor} label={label} value={value} weight={weight} />
        ))}
      </div>

      <p className="border-t border-border pt-3 text-[11px] leading-relaxed text-muted-foreground">
        Each signal is scored 0–1 and combined using the weights set when the project ran. Bar length shows
        the raw signal; the multiplier shows how much it counted.
      </p>
    </div>
  );
}

function FactorBar({ label, value, weight }: { label: string; value: number; weight: number }) {
  const pct = Math.round(value * 100);
  const tone = value >= 0.7 ? 'bg-success' : value >= 0.45 ? 'bg-primary' : value >= 0.25 ? 'bg-warning' : 'bg-muted-foreground/50';

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="flex items-center gap-1.5">
          {weight !== 1 && (
            <span className="text-[10px] tabular text-muted-foreground/70">×{weight.toFixed(1)}</span>
          )}
          <AnimatedNumber value={pct} countUp className="font-medium" />
        </span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-muted">
        <div
          className={cn('h-full rounded-full transition-[width] duration-500', tone)}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
