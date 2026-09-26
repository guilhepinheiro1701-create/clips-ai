'use client';

/**
 * The application chrome.
 *
 * Desktop gets a persistent sidebar; below `lg` it collapses into a drawer, and
 * the top bar gains the trigger. The drawer closes on navigation, on Escape and
 * on backdrop click, and it locks body scroll while open.
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LogOut, Menu, Plus, User as UserIcon } from 'lucide-react';
import { motion } from 'motion/react';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { ShimmerButton } from '@/components/magicui/shimmer-button';
import { AnimatedThemeToggler } from '@/components/magicui/animated-theme-toggler';
import { BorderBeam } from '@/components/magicui/border-beam';
import { Logo } from './logo';
import { CommandPalette, CommandPaletteTrigger } from './command-palette';
import { SidebarNav } from './sidebar-nav';
import { NotificationBell } from './notification-bell';
import { DemoModeBanner } from './demo-mode-banner';
import { useTheme } from '@/components/theme-provider';
import { api } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import type { Capabilities } from '@/types';

export interface ShellUser {
  id: string;
  name: string;
  email: string;
  plan: string;
  avatarColor: string;
}

export function AppShell({
  user,
  capabilities,
  children,
}: {
  user: ShellUser;
  capabilities: Capabilities;
  children: React.ReactNode;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const pathname = usePathname();
  const isEditor = (pathname ?? '').startsWith('/clips/');
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();

  const [paletteOpen, setPaletteOpen] = useState(false);

  // Close the drawer whenever the route changes. Escape, focus trapping and the
  // scroll lock come with the Sheet.
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  const signOut = useCallback(async () => {
    await api.post('/api/auth/logout').catch(() => {});
    router.push('/login');
    router.refresh();
  }, [router]);

  const initials = user.name
    .split(' ')
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const sidebar = (
    <div className="flex h-full flex-col gap-6 p-4">
      <div className="flex items-center justify-between px-1">
        <Link href="/dashboard" className="rounded-md focus-visible:ring-2 focus-visible:ring-ring">
          <Logo />
        </Link>
      </div>

      <ShimmerButton
        onClick={() => {
          setDrawerOpen(false);
          router.push('/projects/new');
        }}
        background="linear-gradient(135deg, hsl(255 86% 62%) 0%, hsl(268 84% 58%) 55%, hsl(200 90% 52%) 100%)"
        shimmerColor="#ffffff"
        shimmerDuration="2.6s"
        borderRadius="0.75rem"
        className="w-full justify-start gap-2 px-4 py-2.5 text-sm font-semibold shadow-lg shadow-primary/25"
      >
        <Plus className="size-4" />
        Create new project
      </ShimmerButton>

      <div className="-mx-1 flex-1 overflow-y-auto px-1">
        <SidebarNav onNavigate={() => setDrawerOpen(false)} />
      </div>

      <PlanCard plan={user.plan} />
    </div>
  );

  return (
    <div className="min-h-dvh bg-background">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-border bg-surface lg:block">
        {sidebar}
      </aside>

      {/* Mobile drawer */}
      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent side="left" className="w-[17rem] border-r border-border bg-surface p-0 sm:max-w-[17rem]">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          {sidebar}
        </SheetContent>
      </Sheet>

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border bg-background/85 px-4 backdrop-blur-md sm:px-6">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open menu"
          >
            <Menu className="size-4" />
          </Button>

          <Link href="/dashboard" className="lg:hidden">
            <Logo showWordmark={false} />
          </Link>

          <div className="flex flex-1 justify-center md:justify-start">
            <CommandPaletteTrigger onOpen={() => setPaletteOpen(true)} />
          </div>

          <AnimatedThemeToggler
            theme={resolvedTheme}
            onThemeChange={setTheme}
            aria-label={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} theme`}
            className="grid size-9 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [&_svg]:size-4"
          />

          <NotificationBell />

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                className="rounded-full ring-offset-background transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                aria-label="Account menu"
              >
                <Avatar className="size-8 ring-1 ring-border">
                  <AvatarFallback
                    className="text-white"
                    style={{ backgroundColor: user.avatarColor }}
                  >
                    {initials || <UserIcon className="size-4" />}
                  </AvatarFallback>
                </Avatar>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel className="font-normal">
                <p className="truncate text-sm font-medium text-foreground">{user.name}</p>
                <p className="truncate text-xs text-muted-foreground">{user.email}</p>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href="/settings">
                  <UserIcon />
                  Settings
                </Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive onSelect={() => void signOut()}>
                <LogOut />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>

        <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} onSignOut={() => void signOut()} />

        {/* One container for every page, so content lines up from screen to
            screen instead of each page choosing its own width and gutter. */}
        <main className="min-h-[calc(100dvh-3.5rem)] px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto w-full max-w-[88rem]">
            {/* Not in the editor: it is a workspace where every row of pixels
                is doing something, and a standing advisory pushes the timeline
                off the bottom of the screen. It is on every other page. */}
            {!isEditor && <DemoModeBanner capabilities={capabilities} />}
            {/* A short fade-and-rise between pages, keyed on the route so it
                plays on navigation and nowhere else. */}
            <motion.div
              key={pathname}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            >
              {children}
            </motion.div>
          </div>
        </main>
      </div>
    </div>
  );
}

function PlanCard({ plan }: { plan: string }) {
  return (
    <div className="relative overflow-hidden rounded-xl border border-border bg-background/60 p-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">Plan</span>
        <span
          className={cn(
            'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide',
            plan === 'FREE' ? 'bg-muted text-muted-foreground' : 'bg-brand-gradient text-white',
          )}
        >
          {plan}
        </span>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
        {plan === 'FREE'
          ? '10 videos per month, 5 GB of storage.'
          : 'Higher limits and watermark-free exports.'}
      </p>
      <BorderBeam size={60} duration={9} colorFrom="hsl(255 86% 62%)" colorTo="hsl(190 90% 50%)" />
    </div>
  );
}
