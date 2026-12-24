/**
 * The job shape the UI polls. Progress and step state come straight from the
 * database — there is no client-side simulation anywhere.
 */
import { inPortuguese } from '@/lib/errors-pt';
import { logInPortuguese } from '@/lib/log-pt';
import { stepWord } from '@/lib/words';
import 'server-only';
import { Prisma } from '@prisma/client';

export const jobSelect = {
  id: true,
  projectId: true,
  type: true,
  status: true,
  stage: true,
  progress: true,
  attempts: true,
  maxAttempts: true,
  errorMessage: true,
  errorCode: true,
  cancelRequested: true,
  result: true,
  startedAt: true,
  finishedAt: true,
  createdAt: true,
  updatedAt: true,
  steps: {
    orderBy: { index: 'asc' as const },
    select: {
      key: true,
      label: true,
      index: true,
      status: true,
      progress: true,
      weight: true,
      errorMessage: true,
      startedAt: true,
      finishedAt: true,
    },
  },
  logs: {
    orderBy: { createdAt: 'desc' as const },
    take: 60,
    select: { id: true, level: true, stepKey: true, message: true, createdAt: true },
  },
} satisfies Prisma.JobSelect;

export type JobRow = Prisma.JobGetPayload<{ select: typeof jobSelect }>;

export function toJobDto(row: JobRow) {
  return {
    ...row,
    errorMessage: inPortuguese(row.errorMessage),
    steps: row.steps.map((s) => ({ ...s, label: stepWord(s), errorMessage: inPortuguese(s.errorMessage) })),
    // Oldest first reads naturally in a log panel.
    logs: row.logs.map((l) => ({ ...l, message: logInPortuguese(l.message) })).reverse(),
    /** Seconds elapsed, so the UI can show a duration without a second clock. */
    elapsedSec: row.startedAt
      ? Math.max(0, Math.round(((row.finishedAt ?? new Date()).getTime() - row.startedAt.getTime()) / 1000))
      : 0,
  };
}

export type JobDto = ReturnType<typeof toJobDto>;
