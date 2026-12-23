'use client';

/** Why this clip was chosen: the scorer's own numbers, to be judged rather than trusted. */
import { EmptyState } from '@/components/common/empty-state';
import { Panel } from '@/components/glass';
import { MomentKindExplainer } from '@/features/projects/moment-guide';
import { ScoreRing } from '@/features/projects/score-ring';
import { factorWord, highlightWord } from '@/lib/words';
import { SCORE_FACTORS, STREAM_SCORE_FACTORS, type ScoreBreakdown } from '@/types';

export function ScorePanel({ score, reason, kind }: { score: ScoreBreakdown | null; reason: string; kind?: string | null }) {
  if (!score) return <Panel><EmptyState title="Sem nota" description="Este clipe foi criado à mão." className="py-10" /></Panel>;
  const factors = [
    ...STREAM_SCORE_FACTORS.filter((f) => typeof score.factors[f] === 'number').map((f) => ({ key: f as string, value: score.factors[f] ?? 0, weight: 1 })),
    ...SCORE_FACTORS.map((f) => ({ key: f as string, value: score.factors[f] ?? 0, weight: score.weights[f] ?? 1 })),
  ].sort((a, b) => b.value * b.weight - a.value * a.weight);
  return (
    <>
      <Panel title="Nota" className="space-y-4">
        <div className="flex items-center gap-4">
          <ScoreRing score={score.total} size={64} strokeWidth={5} />
          <p className="min-w-0 text-[15px] leading-[21px] text-foreground/85">{reason}</p>
        </div>
        {score.highlights.length > 0 && <div className="flex flex-wrap gap-1.5">{score.highlights.map((h) => <span key={h} className="rounded-full bg-foreground/[0.08] px-3 py-1 text-[13px] leading-[18px]">{highlightWord(h)}</span>)}</div>}
        <MomentKindExplainer kind={kind} />
      </Panel>
      <Panel title="O que contou" className="space-y-4">
        {factors.map((f) => (
          <div key={f.key} className="space-y-2">
            <p className="flex items-baseline justify-between gap-3 text-[15px] leading-[21px]">
              <span>{factorWord(f.key)}</span>
              <span className="tabular-nums text-muted-foreground">{f.weight !== 1 && <span className="mr-2 text-[13px] text-foreground/45">peso {f.weight.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}</span>}{Math.round(f.value * 100)}</span>
            </p>
            <div className="h-1.5 overflow-hidden rounded-full bg-foreground/10"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.round(f.value * 100)}%`, opacity: 0.45 + 0.55 * f.value }} /></div>
          </div>
        ))}
      </Panel>
    </>
  );
}
