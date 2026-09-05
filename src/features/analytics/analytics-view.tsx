'use client';

/**
 * Analytics.
 *
 * Every number here is computed from rows in the database. When there is
 * nothing to report the page says so and points at the action that would
 * produce data — it does not draw an empty chart pretending to be a full one.
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Award,
  BarChart3,
  Clapperboard,
  Clock,
  Download,
  FolderKanban,
  HardDrive,
  Plus,
  Sparkles,
  Video,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { StatCardSkeleton, Skeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { ScoreRing } from '@/features/projects/score-ring';
import { api, describeError } from '@/lib/client/api';
import { localFileUrl } from '@/lib/client/media';
import { cn, formatBytes, formatDuration, formatNumber, percent } from '@/lib/utils';

interface AnalyticsData {
  hasData: boolean;
  summary: {
    projects: number;
    clips: number;
    rendered: number;
    exports: number;
    averageScore: number | null;
    bestScore: number | null;
    scoredClips: number;
    sourceMinutes: number;
    clipMinutes: number;
  };
  monthly: {
    period: string;
    videosProcessed: number;
    videoLimit: number;
    clipsGenerated: number;
    clipsExported: number;
    minutesProcessed: number;
    renderSeconds: number;
    storageBytes: number;
    storageLimitBytes: number;
  };
  history: Array<{
    period: string;
    videosProcessed: number;
    clipsGenerated: number;
    clipsExported: number;
    minutesProcessed: number;
  }>;
  durationBuckets: Array<{ label: string; count: number }>;
  clipsByStatus: Array<{ status: string; count: number }>;
  topClips: Array<{
    id: string;
    title: string;
    projectId: string;
    thumbnailKey: string | null;
    start: number;
    end: number;
    score: { total: number; highlights: string[] } | null;
    project: { name: string };
  }>;
}

export function AnalyticsView() {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setError(null);
      setData(await api.get<AnalyticsData>('/api/analytics'));
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <div className="mx-auto max-w-7xl">
        <ErrorState title={error.title} message={error.message} onRetry={() => void load()} />
      </div>
    );
  }

  if (loading || !data) {
    return (
      <div className="mx-auto max-w-7xl space-y-6">
        <Skeleton className="h-9 w-40" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <StatCardSkeleton key={i} />
          ))}
        </div>
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }

  if (!data.hasData) {
    return (
      <div className="mx-auto max-w-7xl space-y-6">
        <PageHeader title="Analytics" description="Clip production, scores and usage." />
        <EmptyState
          icon={BarChart3}
          title="No data yet"
          description="Process your first video and this page fills in with real numbers — score distribution, clip lengths and monthly usage."
          action={
            <Button asChild variant="gradient">
              <Link href="/projects/new">
                <Plus className="size-4" />
                Create your first project
              </Link>
            </Button>
          }
        />
      </div>
    );
  }

  const { summary, monthly, history, durationBuckets, topClips } = data;
  const maxHistory = Math.max(1, ...history.map((h) => Math.max(h.clipsGenerated, h.videosProcessed)));
  const maxBucket = Math.max(1, ...durationBuckets.map((b) => b.count));

  return (
    <div className="mx-auto max-w-7xl space-y-8">
      <PageHeader
        title="Analytics"
        description="Everything below is computed from your actual projects — no estimates."
      />

      {/* Headline stats */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat icon={FolderKanban} label="Videos processed" value={formatNumber(summary.projects)} hint={`${summary.sourceMinutes} minutes of source`} />
        <Stat icon={Clapperboard} label="Clips generated" value={formatNumber(summary.clips)} hint={`${summary.clipMinutes} minutes of output`} />
        <Stat icon={Video} label="Clips rendered" value={formatNumber(summary.rendered)} hint={`${formatNumber(summary.exports)} exported`} />
        <Stat
          icon={Award}
          label="Average score"
          value={summary.averageScore !== null ? summary.averageScore.toFixed(1) : '—'}
          hint={summary.bestScore !== null ? `Best ${summary.bestScore.toFixed(0)} across ${summary.scoredClips} clips` : 'No scored clips yet'}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Monthly usage */}
        <Card>
          <CardHeader className="pb-4">
            <CardTitle>This month</CardTitle>
            <CardDescription>Billing period {monthly.period}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <UsageBar
              icon={Video}
              label="Videos processed"
              value={monthly.videosProcessed}
              max={monthly.videoLimit}
              format={(v) => String(v)}
            />
            <UsageBar
              icon={HardDrive}
              label="Storage used"
              value={monthly.storageBytes}
              max={monthly.storageLimitBytes}
              format={formatBytes}
            />

            <div className="grid grid-cols-3 gap-4 border-t border-border pt-4">
              <MiniStat label="Clips made" value={formatNumber(monthly.clipsGenerated)} />
              <MiniStat label="Exported" value={formatNumber(monthly.clipsExported)} />
              <MiniStat label="Render time" value={formatDuration(monthly.renderSeconds)} />
            </div>
          </CardContent>
        </Card>

        {/* Clip length distribution */}
        <Card>
          <CardHeader className="pb-4">
            <CardTitle>Clip lengths</CardTitle>
            <CardDescription>How long the generated clips actually are.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {durationBuckets.every((b) => b.count === 0) ? (
              <p className="py-8 text-center text-sm text-muted-foreground">No clips to measure yet.</p>
            ) : (
              durationBuckets.map((bucket) => (
                <div key={bucket.label} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">{bucket.label}</span>
                    <span className="font-medium tabular">{bucket.count}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-brand-gradient transition-[width] duration-700"
                      style={{ width: `${(bucket.count / maxBucket) * 100}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* History */}
      {history.length > 1 && (
        <Card>
          <CardHeader className="pb-4">
            <CardTitle>Recent months</CardTitle>
            <CardDescription>Videos processed and clips generated, per billing period.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex items-end gap-4 overflow-x-auto pb-2">
              {history.map((month) => (
                <div key={month.period} className="flex min-w-[4.5rem] flex-1 flex-col items-center gap-2">
                  <div className="flex h-32 w-full items-end justify-center gap-1.5">
                    <Bar
                      value={month.videosProcessed}
                      max={maxHistory}
                      className="bg-primary/70"
                      label={`${month.videosProcessed} videos`}
                    />
                    <Bar
                      value={month.clipsGenerated}
                      max={maxHistory}
                      className="bg-cyan-500/70"
                      label={`${month.clipsGenerated} clips`}
                    />
                  </div>
                  <span className="text-[11px] tabular text-muted-foreground">{month.period}</span>
                </div>
              ))}
            </div>

            <div className="mt-4 flex justify-center gap-5 border-t border-border pt-3 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm bg-primary/70" aria-hidden />
                Videos processed
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm bg-cyan-500/70" aria-hidden />
                Clips generated
              </span>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Top clips */}
      {topClips.length > 0 && (
        <Card>
          <CardHeader className="pb-4">
            <CardTitle>Highest scoring clips</CardTitle>
            <CardDescription>Ranked by the analysis score, across every project.</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border p-0">
            {topClips.map((clip) => (
              <Link
                key={clip.id}
                href={`/clips/${clip.id}`}
                className="flex items-center gap-4 px-5 py-3 transition-colors hover:bg-accent/40"
              >
                <div className="relative h-14 w-10 shrink-0 overflow-hidden rounded bg-muted">
                  {clip.thumbnailKey ? (
                    <img src={localFileUrl(clip.thumbnailKey)} alt="" className="size-full object-cover" loading="lazy" />
                  ) : (
                    <div className="grid size-full place-items-center">
                      <Clapperboard className="size-4 text-muted-foreground/40" />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{clip.title}</p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {clip.project.name} · {formatDuration(clip.end - clip.start)}
                  </p>
                  {clip.score && clip.score.highlights.length > 0 && (
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground/80">
                      {clip.score.highlights.slice(0, 3).join(' · ')}
                    </p>
                  )}
                </div>

                {clip.score && <ScoreRing score={clip.score.total} size={40} strokeWidth={3.5} />}
              </Link>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-start justify-between">
          <span className="text-xs font-medium text-muted-foreground">{label}</span>
          <Icon className="size-4 text-muted-foreground/60" />
        </div>
        <p className="mt-2 text-2xl font-semibold tabular tracking-tight">{value}</p>
        {hint && <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}

function UsageBar({
  icon: Icon,
  label,
  value,
  max,
  format,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number;
  max: number;
  format: (value: number) => string;
}) {
  const pct = percent(value, max);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-sm">
        <span className="inline-flex items-center gap-2 text-muted-foreground">
          <Icon className="size-3.5" />
          {label}
        </span>
        <span className="tabular">
          <span className="font-medium">{format(value)}</span>
          <span className="text-muted-foreground"> / {format(max)}</span>
        </span>
      </div>
      <Progress value={pct} indicatorClassName={cn(pct >= 90 && 'bg-destructive bg-none')} />
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular">{value}</p>
    </div>
  );
}

function Bar({
  value,
  max,
  className,
  label,
}: {
  value: number;
  max: number;
  className: string;
  label: string;
}) {
  const height = max > 0 ? Math.max(value > 0 ? 4 : 0, (value / max) * 100) : 0;
  return (
    <div
      className={cn('w-4 rounded-t transition-[height] duration-700', className)}
      style={{ height: `${height}%` }}
      title={label}
      role="img"
      aria-label={label}
    />
  );
}
