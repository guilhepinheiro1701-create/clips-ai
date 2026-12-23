'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api, describeError } from '@/lib/client/api';

/** One settings endpoint: its answer, and `run` for a change that answers with the new state (or nothing, to read again). */
export function useSetting<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      setData(await api.get<T>(path));
      setProblem(null);
    } catch (err) {
      setProblem(describeError(err).message);
    }
  }, [path]);
  useEffect(() => void load(), [load]);

  const run = async (work: () => Promise<T | void>, done?: string) => {
    setBusy(true);
    try {
      const next = await work();
      if (next) setData(next);
      else await load();
      if (done) toast.success(done);
      return true;
    } catch (err) {
      toast.error(describeError(err).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { data, setData, problem, busy, run, load };
}
