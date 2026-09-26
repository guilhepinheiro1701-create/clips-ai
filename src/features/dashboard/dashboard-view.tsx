'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Activity,
  ArrowRight,
  Clapperboard,
  Clock,
  FolderKanban,
  HardDrive,
  Plus,
  Sparkles,
  Upload,
} from 'lucide-react';
import { MagicCard } from '@/components/magicui/magic-card';
import { NumberTicker } from '@/components/magicui/number-ticker';
import { BorderBeam } from '@/components/magicui/border-beam';
import { DotPattern } from '@/components/magicui/dot-pattern';
import { ShimmerButton } from '@/components/magicui/shimmer-button';
import { BlurFade } from '@/components/magicui/blur-fade';
import { AnimatedCircularProgressBar } from '@/components/magicui/animated-circular-progress-bar';
import SiriOrb from '@/components/smoothui/siri-orb';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { ProjectCardSkeleton, StatCardSkeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { ProjectCard, formatStage, type ProjectCardData } from '@/features/projects/project-card';
import { api, describeError } from '@/lib/client/api';
import { cn, formatBytes, percent } from '@/lib/utils';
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

export function DashboardView({ firstName }: { firstName: string }) {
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
      <WelcomeBanner firstName={firstName} stats={data?.stats ?? null} />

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
              index={0}
              icon={FolderKanban}
              label="Projects"
              value={data.stats.projects}
              hint={
                data.stats.processing > 0
                  ? `${data.stats.processing} processing now`
                  : `${data.stats.ready} ready`
              }
            />
            <StatCard
              index={1}
              icon={Clapperboard}
              label="Clips generated"
              value={data.stats.clips}
              hint={`${data.stats.rendered} rendered`}
            />
            <StatCard
              index={2}
              icon={Clock}
              label="Minutes processed"
              value={Math.round(data.stats.minutesProcessed)}
              hint="of source video this month"
            />
            <StatCard
              index={3}
              icon={HardDrive}
              label="Storage used"
              value={Math.round((data.stats.storageBytes / 1024 / 1024) * 10) / 10}
              decimals={1}
              unit="MB"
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
              <SiriOrb size="22px" />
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
            {data.recentProjects.map((project, i) => (
              <BlurFade key={project.id} delay={0.05 * i}>
                <ProjectCard project={project} onDeleted={() => void load()} />
              </BlurFade>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

function WelcomeBanner({ firstName, stats }: { firstName: string; stats: DashboardData['stats'] | null }) {
  const router = useRouter();
  const used = stats?.videosThisMonth ?? 0;
  const limit = stats?.videoLimit ?? 0;
  const share = limit ? percent(used, limit) : 0;

  return (
    <BlurFade>
      <section className="relative overflow-hidden rounded-2xl border border-border bg-card">
        <DotPattern className="text-primary/20 [mask-image:radial-gradient(520px_circle_at_85%_40%,white,transparent)]" />
        <div className="absolute -left-20 -top-24 size-72 rounded-full bg-primary/15 blur-3xl" aria-hidden />
        <div className="relative flex flex-col gap-6 p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8">
          <div className="max-w-xl">
            <p className="text-sm font-medium text-primary">{greeting()}{firstName ? `, ${firstName}` : ''}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">What are we clipping today?</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Drop in a long video or paste a link. Transcription, scoring, reframing and captions run on their own.
            </p>
            <ShimmerButton
              onClick={() => router.push('/projects/new')}
              background="linear-gradient(135deg, hsl(255 86% 62%) 0%, hsl(268 84% 58%) 55%, hsl(200 90% 52%) 100%)"
              shimmerColor="#ffffff"
              borderRadius="0.75rem"
              className="mt-5 gap-2 px-5 py-2.5 text-sm font-semibold shadow-lg shadow-primary/25"
            >
              <Plus className="size-4" />
              New project
            </ShimmerButton>
          </div>

          {stats && (
            <div className="flex items-center gap-4 self-start rounded-xl border border-border bg-background/70 p-4 backdrop-blur sm:self-auto">
              <AnimatedCircularProgressBar
                value={share}
                gaugePrimaryColor={share >= 90 ? 'hsl(var(--destructive))' : 'hsl(var(--primary))'}
                gaugeSecondaryColor="hsl(var(--muted))"
                className="size-20 text-lg [&_[data-current-value]]:after:text-xs [&_[data-current-value]]:after:content-['%']"
              />
              <div>
                <p className="text-sm font-medium">Videos this month</p>
                <p className="text-2xl font-semibold tabular-nums">
                  {used}
                  <span className="text-base font-normal text-muted-foreground"> / {limit}</span>
                </p>
                <p className="text-xs text-muted-foreground">Resets at the start of the month</p>
              </div>
            </div>
          )}
        </div>
        <BorderBeam size={120} duration={12} colorFrom="hsl(255 86% 62%)" colorTo="hsl(190 90% 50%)" />
      </section>
    </BlurFade>
  );
}

function StatCard({
  index,
  icon: Icon,
  label,
  value,
  decimals = 0,
  unit,
  hint,
  progress,
}: {
  index: number;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number;
  decimals?: number;
  unit?: string;
  hint?: string;
  progress?: number;
}) {
  return (
    // h-full with the footer pushed down keeps the four cards' baselines in
    // line even though only one of them carries a progress bar.
    <BlurFade delay={0.05 * index} className="h-full">
      <MagicCard className="h-full rounded-xl border border-border" gradientColor="hsl(255 86% 62% / 0.1)">
        <div className="flex h-full flex-col p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-muted-foreground">{label}</span>
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <Icon className="size-4" />
            </span>
          </div>
          <p className="mt-3 text-3xl font-semibold leading-none tracking-tight">
            {value > 0 ? <NumberTicker value={value} decimalPlaces={decimals} /> : '0'}
            {unit && <span className="ml-1 text-base font-medium text-muted-foreground">{unit}</span>}
          </p>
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
        </div>
      </MagicCard>
    </BlurFade>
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
    <Link href={href} className="group block rounded-xl focus-visible:ring-2 focus-visible:ring-ring">
      <MagicCard className="h-full rounded-xl border border-border" gradientColor="hsl(255 86% 62% / 0.12)">
        <div className="flex items-start gap-3 p-4">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary transition-transform duration-300 group-hover:scale-110">
            <Icon className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-medium">{title}</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{description}</span>
          </span>
          <ArrowRight className="ml-auto mt-1 size-4 shrink-0 text-muted-foreground opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-100" />
        </div>
      </MagicCard>
    </Link>
  );
}
