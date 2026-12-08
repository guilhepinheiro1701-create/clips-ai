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
  Plus,
  Sparkles,
  Video,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { StatCardSkeleton, Skeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/common/page-header';
import { MediaImage } from '@/components/common/media-image';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { ScoreRing } from '@/features/projects/score-ring';
import { MagicCard } from '@/components/magicui/magic-card';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { BlurFade } from '@/components/magicui/blur-fade';
import { ContributionGraph } from '@/components/smoothui/contribution-graph';
import dynamic from 'next/dynamic';

// recharts is most of this page's JavaScript; the charts sit below the
// headline numbers, so they load after them instead of holding them up.
const chartFallback = () => <Skeleton className="h-56 w-full rounded-lg" />;
const ClipLengthChart = dynamic(() => import('./charts').then((m) => m.ClipLengthChart), { ssr: false, loading: chartFallback });
const MonthlyCharts = dynamic(() => import('./charts').then((m) => m.MonthlyCharts), { ssr: false, loading: chartFallback });
import { api, describeError } from '@/lib/client/api';
import { localFileUrl } from '@/lib/client/media';
import { formatBytes, formatDuration, formatNumber } from '@/lib/utils';

interface QualityNumbers {
  kept: number;
  rejected: number;
  trimmed: number;
  hitRate: number | null;
  topHitRate: number | null;
  edgeShiftSec: number | null;
}

interface AnalyticsData {
  hasData: boolean;
  quality?: {
    overall: QualityNumbers;
    byFamily: Record<string, QualityNumbers>;
    byMonth: Array<{ period: string } & QualityNumbers>;
  };
  activity: { year: number; days: Array<{ date: string; count: number; level: number }> };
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
    clipsGenerated: number;
    clipsExported: number;
    minutesProcessed: number;
    renderSeconds: number;
    storageBytes: number;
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

  return (
    <div className="mx-auto max-w-7xl space-y-8">
      <PageHeader
        title="Analytics"
        description="Everything below is computed from your actual projects — no estimates."
      />

      {/* Headline stats */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat index={0} icon={FolderKanban} label="Videos processed" value={summary.projects} hint={`${summary.sourceMinutes} minutes of source`} />
        <Stat index={1} icon={Clapperboard} label="Clips generated" value={summary.clips} hint={`${summary.clipMinutes} minutes of output`} />
        <Stat index={2} icon={Video} label="Clips rendered" value={summary.rendered} hint={`${formatNumber(summary.exports)} exported`} />
        <Stat
          index={3}
          icon={Award}
          label="Average score"
          value={summary.averageScore}
          decimals={1}
          hint={summary.bestScore !== null ? `Best ${summary.bestScore.toFixed(0)} across ${summary.scoredClips} clips` : 'No scored clips yet'}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Monthly usage */}
        <Card>
          <CardHeader className="pb-4">
            <CardTitle>This month</CardTitle>
            <CardDescription>{monthly.period}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-2 gap-4">
              <MiniStat label="Videos processed" value={formatNumber(monthly.videosProcessed)} />
              <MiniStat label="Storage used" value={formatBytes(monthly.storageBytes)} />
            </div>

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
              <ClipLengthChart buckets={durationBuckets} />
            )}
          </CardContent>
        </Card>
      </div>

      {/* History */}
      {history.length > 1 && (
        <Card>
          <CardHeader className="pb-4">
            <CardTitle>Recent months</CardTitle>
            <CardDescription>Videos processed and clips generated, per month.</CardDescription>
          </CardHeader>
          <CardContent>
            <MonthlyCharts history={history} />
          </CardContent>
        </Card>
      )}

      {/* Suggestion quality */}
      {data.quality && <QualityCard quality={data.quality} />}

      {/* Activity */}
      <Card>
        <CardHeader className="pb-4">
          <CardTitle>Activity in {data.activity.year}</CardTitle>
          <CardDescription>Clips generated per day. Hover a day for its count.</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <ContributionGraph year={data.activity.year} data={data.activity.days} showTooltips showLegend className="min-w-[46rem]" />
        </CardContent>
      </Card>

      {/* Top clips */}
      {topClips.length > 0 && (
        <Card>
          <CardHeader className="pb-4">
            <CardTitle>Highest scoring clips</CardTitle>
            <CardDescription>Ranked by the analysis score, across every project.</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border p-0">
            {topClips.map((clip, i) => (
              <BlurFade key={clip.id} delay={i * 0.05}>
              <Link
                href={`/clips/${clip.id}`}
                className="flex items-center gap-4 px-5 py-3 transition-colors hover:bg-accent/40"
              >
                <div className="relative h-14 w-10 shrink-0 overflow-hidden rounded bg-muted">
                  <MediaImage
                    src={clip.thumbnailKey ? localFileUrl(clip.thumbnailKey) : null}
                    className="size-full object-cover"
                    loading="lazy"
                    fallback={
                      <div className="grid size-full place-items-center">
                        <Clapperboard className="size-4 text-muted-foreground/40" />
                      </div>
                    }
                  />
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
              </BlurFade>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Stat({
  index,
  icon: Icon,
  label,
  value,
  decimals = 0,
  hint,
}: {
  index: number;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number | null;
  decimals?: number;
  hint?: string;
}) {
  return (
    <BlurFade delay={index * 0.05} className="h-full">
      <MagicCard className="h-full rounded-xl border border-border" gradientColor="hsl(var(--foreground) / 0.06)">
        <div className="p-5">
          <div className="flex items-start justify-between">
            <span className="text-xs font-medium text-muted-foreground">{label}</span>
            <span className="grid size-7 place-items-center rounded-lg bg-primary/10 text-primary">
              <Icon className="size-3.5" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-semibold tracking-tight">
            {value === null ? '—' : <AnimatedNumber value={value} decimals={decimals} countUp />}
          </p>
          {hint && <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
      </MagicCard>
    </BlurFade>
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

const FAMILY_LABEL: Record<string, string> = { video: 'Videos', shorts: 'Stream Shorts', long: 'Stream long videos' };
const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}%`);

/**
 * How good the suggestions are, judged by what was done with them: the share
 * of judged clips that were kept, the same for each project's first five
 * picks, and how far edges usually get moved.
 */
function QualityCard({ quality }: { quality: NonNullable<AnalyticsData['quality']> }) {
  const rows: Array<{ label: string } & QualityNumbers> = [
    { label: 'All', ...quality.overall },
    ...Object.entries(quality.byFamily).map(([family, n]) => ({ label: FAMILY_LABEL[family] ?? family, ...n })),
    ...quality.byMonth.map((m) => ({ ...m, label: m.period })),
  ];
  const judged = quality.overall.kept + quality.overall.rejected + quality.overall.trimmed;
  return (
    <Card>
      <CardHeader className="pb-4">
        <CardTitle>How good the suggestions are</CardTitle>
        <CardDescription>
          Measured by what you do with clips: rendering one keeps it, deleting an unrendered one rejects it, moving its
          edges is a trim. Watch these numbers after a change to the algorithm or the AI.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {judged === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nothing to measure yet. Render the clips you like and delete the ones you do not; the numbers fill in from there.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium" />
                  <th className="py-2 pr-3 font-medium" title="Of the clips you rendered or deleted, the share you rendered">Kept</th>
                  <th className="py-2 pr-3 font-medium" title="The same, for each project's first five suggestions">Top 5 kept</th>
                  <th className="py-2 pr-3 font-medium" title="How far you usually move an edge">Edge moved</th>
                  <th className="py-2 font-medium">Verdicts</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {rows.map((r, i) => (
                  <tr key={`${r.label}-${i}`} className={i === 0 ? 'border-b border-border font-medium' : 'border-b border-border/50 last:border-0'}>
                    <td className="py-2 pr-3">{r.label}</td>
                    <td className="py-2 pr-3">{pct(r.hitRate)}</td>
                    <td className="py-2 pr-3">{pct(r.topHitRate)}</td>
                    <td className="py-2 pr-3">{r.edgeShiftSec === null ? '—' : `${r.edgeShiftSec}s`}</td>
                    <td className="py-2 text-muted-foreground">
                      {r.kept} kept · {r.rejected} deleted · {r.trimmed} trimmed
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

