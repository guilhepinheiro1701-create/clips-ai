'use client';

/**
 * The room every page is in: the wallpaper with its one light, and the way
 * between places.
 *
 * A wide screen keeps a sidebar: search, the places, and the latest projects
 * as a list of conversations would look. A narrow one gets the phone app's
 * dock and a sheet with everything else. Inside the phone app ("embedded")
 * there is only the room: the app brings its own bar and Back.
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LogOut, Menu, Plus, Search } from 'lucide-react';
import { motion } from 'motion/react';
import { Pip, Poster, Ring } from '@/components/glass';
import { lit, projectHue, useRouteLight } from '@/components/glass/light';
import { Lumi } from '@/components/lumi/lumi';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { api } from '@/lib/client/api';
import { localFileUrl } from '@/lib/client/media';
import { cn, formatRelativeTime } from '@/lib/utils';
import type { Capabilities } from '@/types';
import type { ProjectCardData } from '@/features/projects/project-card';
import { CommandPalette } from './command-palette';
import { DemoModeBanner } from './demo-mode-banner';
import { Logo } from './logo';
import { Room } from './room';
import { NAV_ITEMS, activeHref } from './navigation';
import { NotificationBell } from './notification-bell';
import { PageCommandsProvider } from './page-commands';
import { useShellData } from './use-shell-data';

export interface ShellUser {
  id: string;
  name: string;
  email: string;
  avatarColor: string;
}

export function AppShell({
  user,
  capabilities,
  canSignOut,
  embedded = false,
  children,
}: {
  user: ShellUser;
  capabilities: Capabilities;
  /** False with SINGLE_USER: there is no session to leave. */
  canSignOut: boolean;
  /** Inside the phone app: no navigation of our own. */
  embedded?: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname() ?? '';
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const { projects, waiting } = useShellData(!embedded);
  const isEditor = pathname.startsWith('/clips/');
  const current = activeHref(pathname);
  const docked = NAV_ITEMS.some((i) => i.dock && i.href === pathname);

  useRouteLight(pathname);
  useEffect(() => setMenuOpen(false), [pathname]);

  const signOut = useCallback(async () => {
    await api.post('/api/auth/logout').catch(() => {});
    router.push('/login');
    router.refresh();
  }, [router]);

  const search = (
    <button
      type="button"
      onClick={() => {
        setMenuOpen(false);
        setPaletteOpen(true);
      }}
      className="press flex h-11 w-full items-center gap-2.5 rounded-full bg-foreground/[0.06] px-4 text-[15px] text-foreground/55 hover:bg-foreground/10 hover:text-foreground"
    >
      <Search className="size-[18px]" />
      <span className="flex-1 text-left">Buscar</span>
      <Kbd className="hidden lg:inline-flex">⌘K</Kbd>
    </button>
  );

  const places = (
    <>
      <nav aria-label="Principal" className="space-y-5">
        {(['main', 'library', 'tools'] as const).map((section) => (
          <div key={section} className="space-y-0.5">
            {NAV_ITEMS.filter((i) => i.section === section).map((item) => {
              const on = current === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={on ? 'page' : undefined}
                  className={cn(
                    'press relative flex h-10 items-center gap-3 rounded-lg px-3 text-[15px] font-medium',
                    on ? 'text-tint' : 'text-foreground/70 hover:bg-foreground/[0.06] hover:text-foreground',
                  )}
                >
                  {on && <motion.span layoutId="place" className="absolute inset-0 rounded-lg bg-primary/15" transition={{ type: 'spring', bounce: 0.12, duration: 0.45 }} aria-hidden />}
                  <item.icon className="relative size-5 shrink-0" />
                  <span className="relative flex-1 truncate">{item.label}</span>
                  {item.href === '/review' && waiting > 0 && (
                    <span className="relative rounded-full bg-primary px-2 text-[12px] font-semibold leading-5 tabular-nums text-primary-foreground" aria-label={`${waiting} para revisar`}>
                      {waiting}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      {projects.length > 0 && (
        <div className="mt-6">
          <p className="px-3 pb-1.5 text-[13px] font-medium text-foreground/50">Projetos recentes</p>
          <ul className="space-y-0.5">
            {projects.map((p) => (
              <li key={p.id}>
                <ProjectLink project={p} active={pathname === `/projects/${p.id}`} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-6 flex items-center gap-2 px-3 pb-2 text-[13px] text-foreground/50">
        <span className="min-w-0 flex-1 truncate" title={user.email}>{user.name}</span>
        {canSignOut && (
          <Button variant="ghost" size="sm" onClick={() => void signOut()}>
            <LogOut className="size-4" /> Sair
          </Button>
        )}
      </div>
    </>
  );

  return (
    <PageCommandsProvider>
      <Room />

      {!embedded && (
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-[280px] flex-col bg-black/20 shadow-[inset_-1px_0_0_rgb(255_255_255/0.055)] lg:flex">
          <div className="flex items-center gap-1 px-4 pb-3 pt-5">
            <Link href="/dashboard" aria-label="ClipForge, início" className="min-w-0 flex-1 rounded-lg">
              <Logo />
            </Link>
            <NotificationBell />
            <Button asChild variant="ghost" size="icon" aria-label="Novo projeto">
              <Link href="/projects/new"><Plus /></Link>
            </Button>
          </div>
          <div className="px-3 pb-4">{search}</div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 [mask-image:linear-gradient(transparent,black_10px,black_calc(100%-28px),transparent)]">{places}</div>
        </aside>
      )}

      {!embedded && (
        <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
          <SheetContent side="left" className="w-[min(21rem,88vw)] gap-0 overflow-y-auto rounded-r-3xl p-3 pt-5">
            <SheetTitle className="mb-4 px-1"><Logo /></SheetTitle>
            <div className="pb-4">{search}</div>
            {places}
          </SheetContent>
        </Sheet>
      )}

      <div className={cn(!embedded && 'lg:pl-[280px]')}>
        {!embedded && (
          <header className="flex items-center gap-1 px-4 pt-[calc(env(safe-area-inset-top)+12px)] lg:hidden">
            <Link href="/dashboard" aria-label="ClipForge, início" className="mr-auto rounded-full">
              <Pip size={38} />
            </Link>
            <LumiPill />
            <Button variant="ghost" size="icon" onClick={() => setPaletteOpen(true)} aria-label="Buscar"><Search /></Button>
            <NotificationBell />
            <Button variant="ghost" size="icon" onClick={() => setMenuOpen(true)} aria-label="Abrir o menu"><Menu /></Button>
          </header>
        )}

        <main className={cn('mx-auto w-full', embedded ? 'min-h-dvh px-3 py-4' : 'min-h-dvh max-w-[92rem] px-4 pb-32 pt-4 sm:px-6 lg:px-10 lg:pb-16 lg:pt-8')}>
          {/* Not in the editor, a workspace where every row of pixels is doing something. */}
          {!isEditor && <DemoModeBanner capabilities={capabilities} />}
          <motion.div key={pathname} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', bounce: 0, duration: 0.5 }}>
            {children}
          </motion.div>
        </main>
      </div>

      {!embedded && docked && <Dock current={pathname} waiting={waiting} />}

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} onSignOut={canSignOut ? () => void signOut() : undefined} />
    </PageCommandsProvider>
  );
}

/** The way to Lumi from the top of every page: its face and its name, as on the phone. */
function LumiPill({ className }: { className?: string }) {
  return (
    <Link
      href="/lumi"
      style={lit(72)}
      className={cn('press glass flex h-11 items-center gap-1.5 rounded-full bg-primary/10 pl-1.5 pr-4 text-[15px] font-semibold text-tint', className)}
    >
      <Lumi size={34} still />
      Lumi
    </Link>
  );
}

function ProjectLink({ project: p, active }: { project: ProjectCardData; active: boolean }) {
  const busy = p.status === 'PROCESSING' && p.job;
  return (
    <Link
      href={`/projects/${p.id}`}
      aria-current={active ? 'page' : undefined}
      style={lit(projectHue(p.id))}
      className={cn('press flex items-center gap-3 rounded-lg px-2.5 py-2', active ? 'bg-primary/15' : 'hover:bg-foreground/[0.06]')}
    >
      {busy ? (
        <Ring value={p.job!.progress / 100} size={36} width={3.5}><span className="text-[10px]">{Math.round(p.job!.progress)}</span></Ring>
      ) : (
        <Poster src={p.video?.posterKey ? localFileUrl(p.video.posterKey) : null} className="size-9 rounded-[10px]" />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium leading-5">{p.name}</span>
        <span className="block truncate text-[12px] leading-4 text-foreground/50">
          {p.status === 'FAILED' ? 'Falhou' : busy ? 'Processando' : `${p.clipCount} ${p.clipCount === 1 ? 'clipe' : 'clipes'}`} · {formatRelativeTime(p.updatedAt)}
        </span>
      </span>
    </Link>
  );
}

function Dock({ current, waiting }: { current: string; waiting: number }) {
  return (
    <nav aria-label="Lugares" className="glass-float fixed bottom-[calc(env(safe-area-inset-bottom)+12px)] left-1/2 z-40 flex w-[min(26rem,calc(100%-20px))] -translate-x-1/2 gap-0.5 rounded-[28px] p-1.5 lg:hidden">
      {NAV_ITEMS.filter((i) => i.dock).map((item) => {
        const on = item.href === current;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={on ? 'page' : undefined}
            aria-label={item.href === '/review' && waiting > 0 ? `${item.label}, ${waiting} para revisar` : item.label}
            className={cn('press relative flex h-[56px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-[22px] transition-colors', on ? 'bg-primary/15 text-tint' : 'text-foreground/65')}
          >
            <span className="relative">
              <item.icon className="size-[23px]" />
              {item.href === '/review' && waiting > 0 && <span className="absolute -right-1 -top-0.5 size-2.5 rounded-full bg-primary" aria-hidden />}
            </span>
            <span className="text-[11px] font-medium leading-3">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
