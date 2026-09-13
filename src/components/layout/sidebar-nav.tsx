'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BarChart3,
  FolderKanban,
  Home,
  Image as ImageIcon,
  LayoutTemplate,
  Palette,
  Plus,
  Settings,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Match nested routes too, e.g. /projects/abc. */
  prefix?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Home', icon: Home },
  { href: '/projects/new', label: 'New project', icon: Plus },
  { href: '/projects', label: 'Projects', icon: FolderKanban, prefix: true },
  { href: '/templates', label: 'Templates', icon: LayoutTemplate },
  { href: '/thumbnails', label: 'Thumbnails', icon: ImageIcon },
  { href: '/brand-kit', label: 'Brand Kit', icon: Palette },
  { href: '/analytics', label: 'Analytics', icon: BarChart3 },
  { href: '/settings', label: 'Settings', icon: Settings },
];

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
    <nav className="flex flex-col gap-0.5" aria-label="Main">
      {NAV_ITEMS.map((item) => {
        const active = current === item.href;
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
              active
                ? 'bg-accent text-accent-foreground'
                : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
            )}
          >
            {active && (
              <span className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-r-full bg-primary" aria-hidden />
            )}
            <Icon className={cn('size-4 shrink-0 transition-colors', active && 'text-primary')} />
            <span className="truncate">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
