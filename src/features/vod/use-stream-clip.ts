'use client';

/**
 * Asking for a clip at a point of the stream, and following the job that
 * makes it. One at a time per project, like the server enforces.
 */
import { useState } from 'react';
import { toast } from 'sonner';
import { api, describeError } from '@/lib/client/api';
import { useJob } from '@/hooks/use-job';
import { stepWord } from '@/lib/words';

export function useStreamClip(projectId: string, onMade: (clipId: string | null) => void) {
  const [jobId, setJobId] = useState<string | null>(null);
  const [pendingAt, setPendingAt] = useState<number | null>(null);
  const { job } = useJob(jobId, {
    onComplete: (finished) => {
      setJobId(null);
      setPendingAt(null);
      if (finished.status === 'COMPLETED') {
        const clipId = (finished.result as { clipId?: string } | null)?.clipId ?? null;
        toast.success('Clipe da live adicionado');
        onMade(clipId);
      } else if (finished.status === 'FAILED') {
        toast.error('Não deu para fazer esse clipe', { description: finished.errorMessage ?? undefined });
      }
    },
  });

  const request = async (vodTime: number, momentId: string | null = null) => {
    setPendingAt(vodTime);
    try {
      const res = await api.post<{ jobId: string }>(`/api/projects/${projectId}/stream-clip`, { vodTime, momentId });
      setJobId(res.jobId);
    } catch (err) {
      setPendingAt(null);
      const d = describeError(err);
      toast.error(d.title, { description: d.message });
    }
  };

  const running = job?.steps.find((s) => s.status === 'RUNNING');
  return {
    request,
    busy: pendingAt !== null,
    pendingAt,
    step: running ? stepWord(running) : null,
    progress: job?.progress ?? 0,
  };
}
