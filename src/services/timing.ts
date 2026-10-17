/**
 * "Where the time went": one line at the end of every job.
 *
 * Built from the step rows (each records when it started and finished) and
 * the job's AI meter. Steps that ran alongside another one are marked, so the
 * parts do not look like they add up to more than the whole.
 */
import type { AiMeter } from '@/ai/meter';

export interface StepTiming {
  key: string;
  label: string;
  startedAt: Date | null;
  finishedAt: Date | null;
}

export interface JobTiming {
  totalMs: number;
  steps: Array<{ key: string; label: string; ms: number; overlapped: boolean }>;
  ai: { calls: number; failed: number; ms: number; tokensPerSec: number | null } | null;
}

/** 4s · 2m 05s · 1h 07m */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

export function jobTiming(steps: StepTiming[], meter: AiMeter | null, totalMs: number): JobTiming {
  const ran = steps
    .filter((s) => s.startedAt && s.finishedAt)
    .map((s) => ({ key: s.key, label: s.label, from: s.startedAt!.getTime(), to: s.finishedAt!.getTime() }))
    .filter((s) => s.to >= s.from);
  const out = ran.map((s) => ({
    key: s.key,
    label: s.label,
    ms: s.to - s.from,
    // Ran at the same time as another step for more than a second.
    overlapped: ran.some((o) => o !== s && Math.min(o.to, s.to) - Math.max(o.from, s.from) > 1000),
  }));
  out.sort((a, b) => b.ms - a.ms);
  const ai =
    meter && meter.calls
      ? {
          calls: meter.calls,
          failed: meter.failed,
          ms: meter.ms,
          tokensPerSec: meter.outputTokens && meter.outputMs ? Math.round((meter.outputTokens / meter.outputMs) * 1000) : null,
        }
      : null;
  return { totalMs, steps: out, ai };
}

/** The log line: the biggest steps first, the AI's share and speed, the total. */
export function describeTiming(t: JobTiming, maxSteps = 6): string {
  const shown = t.steps.filter((s) => s.ms >= 1000).slice(0, maxSteps);
  const parts = shown.map((s) => `${s.label.toLowerCase()} ${formatDuration(s.ms)}${s.overlapped ? ' (in parallel)' : ''}`);
  const ai = t.ai
    ? ` AI: ${t.ai.calls} call${t.ai.calls === 1 ? '' : 's'}${t.ai.failed ? ` (${t.ai.failed} failed)` : ''}, ${formatDuration(t.ai.ms)}` +
      `${t.ai.tokensPerSec ? `, ${t.ai.tokensPerSec} tokens/s` : ''}.`
    : '';
  return `Where the time went (${formatDuration(t.totalMs)} in all): ${parts.join(', ') || 'nothing measurable'}.${ai}`;
}
