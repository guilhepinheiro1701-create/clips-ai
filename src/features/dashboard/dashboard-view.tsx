'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowRight,
  Clapperboard,
  FolderKanban,
  HardDrive,
  Plus,
  Sparkles,
  Upload,
  Video,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { ProjectCardSkeleton, StatCardSkeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { ProjectCard, formatStage, type ProjectCardData } from '@/features/projects/project-card';
import { api, describeError } from '@/lib/client/api';
import { cn, formatBytes, formatNumber, percent } from '@/lib/utils';
import type { Capabilities } from '@/types';

interface DashboardData {
  stats: {
    projects: number;
    processing: number;
    ready: number;
    failed: number;
    clips: number;
    rendered: number;
    storageBytes: number;
    storageLimitBytes: number;
    videosThisMonth: number;
    videoLimit: number;
    minutesProcessed: number;
    period: string;
  };
  recentProjects: ProjectCardData[];
  activeJobs: Array<{
    id: string;
    projectId: string;
    status: string;
    stage: string;
    progress: number;
    project: { name: string };
  }>;
  capabilities: Capabilities;
}

export function DashboardView() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await api.get<DashboardData>('/api/dashboard'));
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Refresh while work is in flight so the progress bars stay honest.
  const hasActiveJobs = (data?.activeJobs.length ?? 0) > 0;
  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 3000);
    return () => clearInterval(timer);
  }, [hasActiveJobs, load]);

  if (error) {
    return (
      <div className="mx-auto max-w-7xl">
        <ErrorState title={error.title} message={error.message} onRetry={() => void load()} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-8">
      <PageHeader
        title="Home"
        description="Your projects, processing status and this month's usage."
      />

      {/* Stats */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {loading || !data ? (
          <>
            <StatCardSkeleton />
            <StatCardSkeleton />
            <StatCardSkeleton />
            <StatCardSkeleton />
          </>
        ) : (
          <>
            <StatCard
              icon={FolderKanban}
              label="Projects"
              value={formatNumber(data.stats.projects)}
              hint={
                data.stats.processing > 0
                  ? `${data.stats.processing} processing now`
                  : `${data.stats.ready} ready`
              }
            />
            <StatCard
              icon={Clapperboard}
              label="Clips generated"
              value={formatNumber(data.stats.clips)}
              hint={`${formatNumber(data.stats.rendered)} rendered`}
            />
            <StatCard
              icon={Video}
              label="Videos this month"
              value={`${data.stats.videosThisMonth}`}
              hint={`of ${data.stats.videoLimit} included`}
              progress={percent(data.stats.videosThisMonth, data.stats.videoLimit)}
            />
            <StatCard
              icon={HardDrive}
              label="Storage used"
              value={formatBytes(data.stats.storageBytes)}
              hint={`of ${formatBytes(data.stats.storageLimitBytes)}`}
              progress={percent(data.stats.storageBytes, data.stats.storageLimitBytes)}
            />
          </>
        )}
      </div>

      {/* Live jobs */}
      {data && data.activeJobs.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60" />
                <span className="relative inline-flex size-2 rounded-full bg-primary" />
              </span>
              Processing now
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.activeJobs.map((job) => (
              <Link
                key={job.id}
                href={`/projects/${job.projectId}`}
                className="block rounded-lg border border-border p-3 transition-colors hover:border-primary/40 hover:bg-accent/40"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate text-sm font-medium">{job.project.name}</span>
                  <span className="shrink-0 text-xs tabular text-muted-foreground">
                    {Math.round(job.progress)}%
                  </span>
                </div>
                <Progress
                  value={job.progress}
                  className="mt-2 h-1"
                  indeterminate={job.status === 'PENDING'}
                />
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {job.status === 'PENDING' ? 'Waiting for a worker…' : formatStage(job.stage)}
                </p>
              </Link>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Quick actions */}
      <div className="grid gap-4 sm:grid-cols-3">
        <QuickAction
          href="/projects/new"
          icon={Upload}
          title="Upload a video"
          description="Drop in a file and configure the analysis."
        />
        <QuickAction
          href="/templates"
          icon={Sparkles}
          title="Caption presets"
          description="Preview and customise the seven built-in styles."
        />
        <QuickAction
          href="/analytics"
          icon={Activity}
          title="Analytics"
          description="Score distribution and monthly usage."
        />
      </div>

      {/* Recent projects */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold tracking-tight">Recent projects</h2>
          {data && data.recentProjects.length > 0 && (
            <Button asChild variant="ghost" size="sm">
              <Link href="/projects">
                View all
                <ArrowRight className="size-3.5" />
              </Link>
            </Button>
          )}
        </div>

        {loading || !data ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <ProjectCardSkeleton />
            <ProjectCardSkeleton />
            <ProjectCardSkeleton />
          </div>
        ) : data.recentProjects.length === 0 ? (
          <EmptyState
            icon={FolderKanban}
            title="No projects yet"
            description="Create your first AI-powered clip from a long-form video."
            action={
              <Button asChild>
                <Link href="/projects/new">
                  <Plus className="size-4" />
                  Create project
                </Link>
              </Button>
            }
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.recentProjects.map((project) => (
              <ProjectCard key={project.id} project={project} onDeleted={() => void load()} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  hint,
  progress,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  hint?: string;
  progress?: number;
}) {
  return (
    // h-full with the footer pushed down keeps the four cards' baselines in
    // line even though only two of them carry a progress bar.
    <Card className="h-full transition-shadow hover:shadow-md">
      <CardContent className="flex h-full flex-col p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium text-muted-foreground">{label}</span>
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
            <Icon className="size-4" />
          </span>
        </div>

        <p className="mt-3 text-3xl font-semibold tabular leading-none tracking-tight">{value}</p>

        <div className="mt-auto space-y-2 pt-4">
          {progress !== undefined && (
            <Progress
              value={progress}
              className="h-1.5"
              indicatorClassName={cn(progress >= 90 && 'bg-destructive bg-none')}
            />
          )}
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
      </CardContent>
    </Card>
  );
}

function QuickAction({
  href,
  icon: Icon,
  title,
  description,
}: {
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
}) {
  return (
    <Link
      href={href}
      className="group flex items-start gap-3 rounded-xl border border-border bg-card p-4 transition-all hover:border-primary/40 hover:shadow-md"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary/15">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{title}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{description}</span>
      </span>
      <ArrowRight className="ml-auto mt-1 size-4 shrink-0 text-muted-foreground opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-100" />
    </Link>
  );
}
