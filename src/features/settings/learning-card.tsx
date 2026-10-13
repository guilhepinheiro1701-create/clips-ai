'use client';

/**
 * What the clip finder has learned from this user — which clips they render
 * or delete, how they move the edges — shown plainly, with a way to reset it.
 */
import { useCallback, useEffect, useState } from 'react';
import { GraduationCap, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { api, describeError } from '@/lib/client/api';
import { useAsync } from '@/hooks/use-async';

interface FamilyLearning {
  family: 'video' | 'shorts' | 'long';
  counts: { kept: number; rejected: number; trimmed: number };
  taste: { strength: number; drivers: Array<{ label: string; direction: 1 | -1 }> } | null;
  edges: { startOffset: number; endOffset: number; examples: number } | null;
}

interface LearningData {
  minimums: { eachSide: number; trims: number };
  families: FamilyLearning[];
}

const FAMILY_LABELS: Record<FamilyLearning['family'], string> = {
  video: 'Videos',
  shorts: 'Stream Shorts',
  long: 'Stream long videos',
};

function edgeText(edges: NonNullable<FamilyLearning['edges']>): string {
  const part = (sec: number, early: string, late: string) =>
    Math.abs(sec) < 0.4 ? null : `${sec < 0 ? early : late} ${Math.abs(sec).toFixed(1)}s`;
  return [part(edges.startOffset, 'start earlier by', 'start later by'), part(edges.endOffset, 'end earlier by', 'end later by')]
    .filter(Boolean)
    .join(', ');
}

export function LearningCard() {
  const [data, setData] = useState<LearningData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await api.get<LearningData>('/api/settings/learning'));
    } catch (err) {
      setError(describeError(err).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const reset = useAsync(() => api.delete<{ removed: number }>('/api/settings/learning'), {
    successMessage: 'Learning reset — new projects score clips the default way.',
    onSuccess: () => {
      setConfirm(false);
      void load();
    },
  });

  const total = data?.families.reduce((n, f) => n + f.counts.kept + f.counts.rejected + f.counts.trimmed, 0) ?? 0;

  return (
    <Card>
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2">
          <GraduationCap className="size-4" />
          Learned from your edits
        </CardTitle>
        <CardDescription>
          Rendering a clip, deleting one, or moving its edges teaches the clip finder what you like. New projects lean
          toward it — a few points of score and a nudge to the edges, never more.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!data && !error && <Skeleton className="h-24 w-full" />}
        {data?.families.map((f) => (
          <div key={f.family} className="rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">{FAMILY_LABELS[f.family]}</span>
              <Badge variant={f.taste || f.edges ? 'success' : 'secondary'}>{f.taste || f.edges ? 'Active' : 'Learning'}</Badge>
              <span className="text-xs text-muted-foreground">
                {f.counts.kept} rendered · {f.counts.rejected} deleted · {f.counts.trimmed} trimmed
              </span>
            </div>
            <ul className="mt-1.5 space-y-0.5 text-xs leading-relaxed text-muted-foreground">
              <li>
                {f.taste
                  ? f.taste.drivers.length
                    ? `Scores favour clips with ${f.taste.drivers.map((d) => `${d.direction > 0 ? 'more' : 'less'} ${d.label.toLowerCase()}`).join(', ')}.`
                    : 'Scores lean toward the profile of the clips you render.'
                  : `Taste kicks in after ${data.minimums.eachSide} rendered and ${data.minimums.eachSide} deleted clips.`}
              </li>
              <li>
                {f.edges
                  ? `Edges follow your trims: ${edgeText(f.edges)}.`
                  : `Edges adapt after ${data.minimums.trims} trimmed clips${f.counts.trimmed >= data.minimums.trims ? ' — so far your trims go both ways, so nothing is moved' : ''}.`}
              </li>
            </ul>
          </div>
        ))}
        {data && total > 0 && (
          <Button variant="outline" size="sm" onClick={() => setConfirm(true)}>
            <RotateCcw className="size-4" />
            Reset what was learned
          </Button>
        )}
      </CardContent>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Reset what was learned?"
        description="Every rendered, deleted and trimmed clip on record is forgotten. Clips you already have are not changed."
        confirmLabel="Reset"
        destructive
        loading={reset.pending}
        onConfirm={() => void reset.run()}
      />
    </Card>
  );
}
