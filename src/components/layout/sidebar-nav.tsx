'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BarChart3,
  CalendarRange,
  ClipboardCheck,
  Brain,
  FolderKanban,
  Home,
  Image as ImageIcon,
  LayoutTemplate,
  Palette,
  Plus,
  Send,
  Settings,
  Star,
} from 'lucide-react';
import { motion } from 'motion/react';
import { cn } from '@/lib/utils';

export interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Match nested routes too, e.g. /projects/abc. */
  prefix?: boolean;
  section: 'Create' | 'Library' | 'Workspace';
}

export const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Home', icon: Home, section: 'Create' },
  { href: '/projects/new', label: 'New project', icon: Plus, section: 'Create' },
  { href: '/projects', label: 'Projects', icon: FolderKanban, prefix: true, section: 'Library' },
  { href: '/favorites', label: 'Favoritos', icon: Star, section: 'Library' },
  { href: '/review', label: 'Revisão', icon: ClipboardCheck, section: 'Library' },
  { href: '/post', label: 'Postar', icon: Send, section: 'Library' },
  { href: '/plano', label: 'Plano', icon: CalendarRange, section: 'Library' },
  { href: '/templates', label: 'Templates', icon: LayoutTemplate, section: 'Library' },
  { href: '/thumbnails', label: 'Thumbnails', icon: ImageIcon, section: 'Library' },
  { href: '/brand-kit', label: 'Brand Kit', icon: Palette, section: 'Workspace' },
  { href: '/learning', label: 'Aprendizado', icon: Brain, section: 'Workspace' },
  { href: '/analytics', label: 'Analytics', icon: BarChart3, section: 'Workspace' },
  { href: '/settings', label: 'Settings', icon: Settings, section: 'Workspace' },
];

const SECTIONS = ['Create', 'Library', 'Workspace'] as const;

/**
 * Which nav item the current route belongs to.
 *
 * The most specific match wins. Matching each item independently lit two at
 * once on /projects/new — "Projects" claimed it by prefix while "New project"
 * claimed it exactly — and every fix for that ends up as a special case per
 * route. Comparing candidates against each other needs no special cases.
 */
export function activeHref(pathname: string, items: NavItem[] = NAV_ITEMS): string | null {
  let best: NavItem | null = null;

  for (const item of items) {
    const matches = item.prefix
      ? pathname === item.href || pathname.startsWith(`${item.href}/`)
      : pathname === item.href;
    if (!matches) continue;
    if (!best || item.href.length > best.href.length) best = item;
  }

  return best?.href ?? null;
}

export function isActive(pathname: string, item: NavItem): boolean {
  return activeHref(pathname) === item.href;
}

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname() ?? '';
  const current = activeHref(pathname);

  return (
    <nav className="flex flex-col gap-5" aria-label="Main">
      {SECTIONS.map((section) => (
        <div key={section} className="flex flex-col gap-0.5">
          <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
            {section}
          </p>
          {NAV_ITEMS.filter((item) => item.section === section).map((item) => {
            const active = current === item.href;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'group relative flex h-9 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors',
                  active ? 'text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {/* One highlight, shared across items: it slides to the new
                    page instead of blinking off here and on there. */}
                {active && (
                  <motion.span
                    layoutId="sidebar-active"
                    className="absolute inset-0 rounded-md bg-accent"
                    transition={{ type: 'spring', bounce: 0.15, duration: 0.45 }}
                    aria-hidden
                  />
                )}
                <Icon
                  className={cn(
                    'relative size-4 shrink-0',
                    active && 'text-foreground',
                  )}
                />
                <span className="relative truncate">{item.label}</span>
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
