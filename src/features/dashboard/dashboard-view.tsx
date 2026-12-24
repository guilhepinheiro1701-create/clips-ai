'use client';

/**
 * Início: the one thing to do now, then everything else at a glance, as on
 * the phone. The hero is the clips waiting for the owner; the bento counts
 * what Claude, the networks and the projects are up to.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CalendarDays, Check, FolderKanban, Inbox, Library, Play, Plus, Send, Star, Wand2 } from 'lucide-react';
import { motion } from 'motion/react';
import { ErrorState } from '@/components/common/error-state';
import { Cell, Figure, Panel, Pip, Poster, Ring, Tag } from '@/components/glass';
import { lit, projectHue } from '@/components/glass/light';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { PostDialog, PostRow } from '@/features/post/post-row';
import { instantOf, isOn, kindOf, usePosts, type Post } from '@/features/post/posts';
import { ProjectCard, type ProjectCardData } from '@/features/projects/project-card';
import { isLive, PLATFORMS, type ReviewItem } from '@/features/review/types';
import { api, describeError } from '@/lib/client/api';
import { localFileUrl } from '@/lib/client/media';
import { cn, formatBytes } from '@/lib/utils';
import { count, stageWord, whole } from '@/lib/words';
import type { ClipDto } from '@/services/clips';

interface Dashboard {
  stats: { projects: number; clips: number; rendered: number; storageBytes: number; videosThisMonth: number; minutesProcessed: number };
  recentProjects: ProjectCardData[];
  activeJobs: Array<{ id: string; projectId: string; status: string; stage: string; progress: number; project: { name: string } }>;
}

export function DashboardView() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [review, setReview] = useState<ReviewItem[] | null>(null);
  const [recent, setRecent] = useState<ClipDto[]>([]);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const { posts, load: loadPosts } = usePosts();

  const load = useCallback(async () => {
    try {
      const [d, r, c] = await Promise.all([
        api.get<Dashboard>('/api/dashboard'),
        api.get<{ items: ReviewItem[] }>('/api/review').catch(() => ({ items: [] })),
        api.get<{ items: ClipDto[] }>('/api/clips?status=RENDERED&sort=recent&pageSize=14').catch(() => ({ items: [] })),
      ]);
      setData(d);
      setReview(r.items);
      setRecent(c.items);
      setError(null);
    } catch (err) {
      setError(describeError(err));
    }
  }, []);
  useEffect(() => void load(), [load]);

  // Quickly while work is in flight, so the ring stays honest; slowly otherwise.
  const working = (data?.activeJobs.length ?? 0) > 0;
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === 'visible' && void load(), working ? 3000 : 30_000);
    return () => clearInterval(timer);
  }, [working, load]);

  if (error && !data) return <ErrorState title={error.title} message={error.message} onRetry={() => void load()} />;
  if (!data || !review) return <Waiting />;

  return (
    <div className="space-y-9">
      <Hero items={review} posts={posts ?? []} onChanged={() => void loadPosts()} />

      <div className="grid items-start gap-x-5 gap-y-8 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <Bento data={data} review={review} posts={posts ?? []} onChanged={() => void loadPosts()} />
        <div className="grid gap-8 md:grid-cols-2 xl:grid-cols-1">
          {data.activeJobs.length > 0 && (
            <Panel bare title={data.activeJobs.length > 1 ? `Processando, ${data.activeJobs.length} projetos` : 'Processando'} className="space-y-2.5">
              {data.activeJobs.slice(0, 3).map((job) => (
                <Link key={job.id} href={`/projects/${job.projectId}`} style={lit(projectHue(job.projectId))} className="glass-link flex items-center gap-4 p-[18px]">
                  <Ring value={job.progress / 100}>{Math.round(job.progress)}%</Ring>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-[17px] font-medium leading-[23px]">{job.project.name}</span>
                    <span className="mt-0.5 block text-[15px] text-muted-foreground">{stageWord(job.status === 'PENDING' ? 'PENDING' : job.stage)}</span>
                  </span>
                </Link>
              ))}
            </Panel>
          )}
          <Week posts={posts ?? []} />
          <Panel title="No total" className="grid grid-cols-2 gap-x-4 gap-y-5">
            <Figure value={whole(data.stats.clips)} label={`clipes, ${whole(data.stats.rendered)} renderizados`} />
            <Figure value={whole(data.stats.projects)} label="projetos" />
            <Figure value={whole(data.stats.minutesProcessed)} label="minutos analisados no mês" />
            <Figure value={formatBytes(data.stats.storageBytes)} label="em disco" />
          </Panel>
        </div>
      </div>

      {recent.length > 0 && (
        <Panel bare title="Renderizados agora">
          <ul className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
            {recent.map((clip) => (
              <li key={clip.id} className="w-[132px] shrink-0 sm:w-[148px]">
                <Link href={`/clips/${clip.id}`} className="press block space-y-2 rounded-xl">
                  <Poster src={clip.thumbnailKey ? localFileUrl(clip.thumbnailKey) : null} className="aspect-[9/16] w-full rounded-2xl" />
                  <span className="line-clamp-2 px-1 text-[13px] font-medium leading-[18px]">{clip.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {data.recentProjects.length > 0 && (
        <Panel bare title="Projetos recentes" trailing={<Button asChild variant="ghost" size="sm"><Link href="/projects">Ver todos</Link></Button>}>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {data.recentProjects.slice(0, 6).map((p) => <ProjectCard key={p.id} project={p} onDeleted={() => void load()} />)}
          </div>
        </Panel>
      )}
    </div>
  );
}

function until(at: Date): string {
  const min = Math.floor((at.getTime() - Date.now()) / 60_000);
  if (min < 1) return 'a qualquer momento';
  if (min < 60) return `em ${min} min`;
  if (min < 24 * 60) return `em ${Math.floor(min / 60)} h ${min % 60} min`;
  return `em ${count(Math.floor(min / 1440), 'dia')}`;
}

/** The one thing to do now: watch what Claude finished. */
function Hero({ items, posts, onChanged }: { items: ReviewItem[]; posts: Post[]; onChanged: () => void }) {
  const waiting = items.filter((i) => i.status === 'pending');
  const next = posts.filter((p) => kindOf(p) === 'scheduled' && p.scheduledAt).sort((a, b) => a.scheduledAt!.localeCompare(b.scheduledAt!))[0];
  const [open, setOpen] = useState(false);
  return (
    <section className="flex flex-col items-center text-center">
      <div className="glow relative grid h-[204px] w-full max-w-[380px] place-items-center">
        {waiting.length === 0 ? <Pip size={150} /> : <Fan items={waiting.slice(0, 3)} />}
      </div>
      <h1 className="mt-3 text-[30px] font-semibold leading-9 tracking-[-0.028em]">{waiting.length === 0 ? 'Tudo em dia' : `${count(waiting.length, 'clipe')} para revisar`}</h1>
      <p className="mt-1.5 line-clamp-2 max-w-md text-balance px-4 text-base text-muted-foreground">
        {waiting.length === 0 ? 'As novas edições do Claude chegam aqui' : waiting[0]!.clip.title || 'Clipe sem título'}
      </p>
      {next && (
        <>
          <Tag tone="accent" className="mt-3" onClick={() => setOpen(true)}>Próximo post {until(new Date(next.scheduledAt!))}</Tag>
          <PostDialog post={next} open={open} onOpenChange={setOpen} onChanged={onChanged} />
        </>
      )}
      <div className="mt-5 flex w-full max-w-[380px] gap-2.5">
        <Button asChild size="lg" className="flex-1">
          {waiting.length === 0 ? <Link href="/projects/new"><Plus /> Novo projeto</Link> : <Link href="/review?status=pending"><Play className="fill-current" /> Começar a revisar</Link>}
        </Button>
        <Button asChild variant="outline" size="icon" className="size-14 text-tint" aria-label="Abrir a agenda"><Link href="/plano"><CalendarDays /></Link></Button>
      </div>
    </section>
  );
}

/** The next few posters, held like cards: the first in front, the others behind it on either side. */
function Fan({ items }: { items: ReviewItem[] }) {
  return (
    <span className="relative block h-[184px] w-[104px]">
      {items.map((item, i) => {
        const turn = i === 0 ? 0 : i === 1 ? -1 : 1;
        return (
          <motion.span
            key={item.id}
            className="absolute inset-0"
            style={{ zIndex: 3 - i }}
            initial={{ opacity: 0, x: 0, rotate: 0, scale: 0.8 }}
            animate={{ opacity: 1, x: turn * 62, y: turn ? 8 : 0, rotate: turn * 9, scale: turn ? 0.86 : 1 }}
            transition={{ type: 'spring', bounce: 0.25, duration: 0.8, delay: 0.05 * i }}
          >
            <Poster src={item.clip.thumbnailKey ? localFileUrl(item.clip.thumbnailKey) : null} className="size-full rounded-xl bg-raised shadow-[0_22px_44px_-10px_rgb(0_0_0/0.7)]" />
          </motion.span>
        );
      })}
    </span>
  );
}

/** Counts, each a way to what it counts. Drafts and failures take their own colour when there are any. */
function Bento({ data, review, posts, onChanged }: { data: Dashboard; review: ReviewItem[]; posts: Post[]; onChanged: () => void }) {
  const [sheet, setSheet] = useState<'drafts' | 'failed' | null>(null);
  const since = Date.now() - 7 * 86_400_000;
  const recent = posts.filter((p) => (instantOf(p)?.getTime() ?? 0) > since);
  const failed = recent.filter((p) => kindOf(p) === 'failed');
  const drafts = recent.filter((p) => kindOf(p) === 'draft');
  const fixing = review.filter((i) => i.status === 'fix_requested').length;
  const approved = review.filter((i) => i.status === 'approved' && !PLATFORMS.some((p) => isLive(i, p))).length;
  const scheduled = posts.filter((p) => kindOf(p) === 'scheduled').length;
  const jobs = data.activeJobs.length;
  const shown = sheet === 'drafts' ? drafts : failed;
  return (
    <Panel bare title="Agora">
      <div className="grid grid-cols-3 gap-2.5">
        <Cell icon={Wand2} name="Ajustando" detail={fixing ? `${fixing} com o Claude` : 'Nenhum'} href="/review?status=fix_requested" />
        <Cell icon={Check} name="Aprovados" detail={approved ? `${approved} esperando` : 'Nenhum'} href="/review?status=approved" />
        <Cell icon={Send} name="Agendados" detail={scheduled ? count(scheduled, 'post') : 'Nenhum'} href="/plano" />
        <Cell icon={Inbox} name="Falta publicar" detail={drafts.length ? `${drafts.length} no TikTok` : 'Nenhum'} hue={drafts.length ? 72 : undefined} {...(drafts.length ? { onClick: () => setSheet('drafts') } : { href: '/plano' })} />
        <Cell icon={AlertTriangle} name="Falhas" detail={failed.length ? `${failed.length} na semana` : 'Nenhuma'} hue={failed.length ? 22 : undefined} {...(failed.length ? { onClick: () => setSheet('failed') } : { href: '/plano' })} />
        <Cell icon={FolderKanban} name="Projetos" detail={jobs ? `${jobs} processando` : `${data.stats.projects} no total`} href="/projects" />
        <Cell icon={Library} name="Biblioteca" detail="Vídeos e sons" href="/library" />
        <Cell icon={Star} name="Favoritos" detail="Com estrela" href="/favorites" />
        <Cell icon={Plus} name="Novo" detail="Vídeo, link ou live" href="/projects/new" />
      </div>
      <Dialog open={sheet !== null} onOpenChange={(o) => !o && setSheet(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{sheet === 'drafts' ? 'Esperando no TikTok' : 'Posts com falha'}</DialogTitle>
            <DialogDescription>{sheet === 'drafts' ? 'Ainda não estão públicos. Publique pela caixa de entrada do TikTok.' : 'Abra um para ver o motivo e tentar de novo.'}</DialogDescription>
          </DialogHeader>
          <div className="max-h-[60dvh] overflow-y-auto">{shown.map((p) => <PostRow key={p.id} post={p} onChanged={onChanged} />)}</div>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

/** Seven days from today: how many posts are out or on their way. */
function Week({ posts }: { posts: Post[] }) {
  const days = useMemo(() => {
    const key = (d: Date) => d.toLocaleDateString('en-CA');
    const byDay = new Map<string, number>();
    for (const p of posts) {
      const at = isOn(p) ? instantOf(p) : null;
      if (at) byDay.set(key(at), (byDay.get(key(at)) ?? 0) + 1);
    }
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() + i);
      return { key: key(d), letter: d.toLocaleDateString('pt-BR', { weekday: 'narrow' }), name: d.toLocaleDateString('pt-BR', { weekday: 'long' }), n: byDay.get(key(d)) ?? 0 };
    });
  }, [posts]);
  const total = days.reduce((n, d) => n + d.n, 0);
  const most = Math.max(1, ...days.map((d) => d.n));
  return (
    <Panel bare title="Próximos 7 dias">
      <Link href="/plano" className="glass-link space-y-[18px] p-5">
        <p className="flex items-baseline gap-[7px] pl-1"><span className="text-[22px] font-semibold leading-7 tabular-nums">{total}</span><span className="text-muted-foreground">{total === 1 ? 'post' : 'posts'}</span></p>
        <span className="flex h-[92px] items-end">
          {days.map((d, i) => (
            <span key={d.key} className="flex flex-1 flex-col items-center gap-[9px]" title={`${d.name}: ${count(d.n, 'post')}`}>
              <span className={cn('w-7 transition-[height] duration-700 ease-glide', d.n ? 'rounded-sm bg-primary' : 'rounded-[2px] bg-foreground/[0.12]')} style={{ height: d.n ? 14 + 54 * (d.n / most) : 4 }} />
              <span className={cn('text-[12px] uppercase leading-4', i === 0 ? 'text-foreground' : 'text-foreground/55')}>{d.letter}</span>
            </span>
          ))}
        </span>
      </Link>
    </Panel>
  );
}

function Waiting() {
  return (
    <div className="space-y-9">
      <div className="flex flex-col items-center gap-4 pt-4">
        <Skeleton className="h-44 w-28 rounded-2xl" />
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-14 w-80 rounded-full" />
      </div>
      <div className="grid grid-cols-3 gap-2.5">{Array.from({ length: 9 }, (_, i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}</div>
    </div>
  );
}
