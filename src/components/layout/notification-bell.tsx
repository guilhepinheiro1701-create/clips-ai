'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import NotificationBadge from '@/components/smoothui/notification-badge';
import { AlertTriangle, Bell, CheckCircle2, Info, Trash2, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { api } from '@/lib/client/api';
import { cn, formatRelativeTime } from '@/lib/utils';

interface NotificationRow {
  id: string;
  level: 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR';
  title: string;
  body: string;
  href: string | null;
  readAt: string | null;
  createdAt: string;
}

const LEVEL_ICON = {
  INFO: Info,
  SUCCESS: CheckCircle2,
  WARNING: AlertTriangle,
  ERROR: XCircle,
} as const;

const LEVEL_COLOR = {
  INFO: 'text-muted-foreground',
  SUCCESS: 'text-success',
  WARNING: 'text-warning',
  ERROR: 'text-destructive',
} as const;

/** Poll slowly — this is a badge, not a chat client. */
const POLL_MS = 30_000;

const TOAST_BY_LEVEL = {
  INFO: toast.info,
  SUCCESS: toast.success,
  WARNING: toast.warning,
  ERROR: toast.error,
} as const;

export function NotificationBell() {
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  /** Ids already on screen or toasted; null until the first load, which only fills it. */
  const seen = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api.get<{ items: NotificationRow[]; unread: number }>('/api/notifications');
      // A job that finishes while the user is elsewhere in the app shows up as
      // a toast, not only as a badge they may not look at. The page the
      // notification points to has its own live feedback, so it is skipped there.
      if (seen.current) {
        for (const item of [...data.items].reverse()) {
          if (seen.current.has(item.id) || item.readAt) continue;
          if (item.href !== pathnameRef.current) {
            const href = item.href;
            TOAST_BY_LEVEL[item.level](item.title, {
              id: `notification:${item.id}`,
              description: item.body || undefined,
              // Long enough to read when it lands while the user is busy elsewhere.
              duration: 8000,
              action: href ? { label: 'Open', onClick: () => router.push(href) } : undefined,
            });
          }
        }
      }
      seen.current = new Set(data.items.map((i) => i.id));
      setItems(data.items);
      setUnread(data.unread);
    } catch {
      // A failed poll is not worth interrupting the user for.
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      // Skip polling while the tab is hidden — it wastes the user's battery.
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const markRead = useCallback(async () => {
    if (!unread) return;
    setUnread(0);
    setItems((prev) => prev.map((i) => ({ ...i, readAt: i.readAt ?? new Date().toISOString() })));
    await api.patch('/api/notifications', {}).catch(() => void load());
  }, [unread, load]);

  const clearAll = useCallback(async () => {
    setItems([]);
    setUnread(0);
    await api.delete('/api/notifications').catch(() => void load());
  }, [load]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          void load();
          void markRead();
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
          <NotificationBadge
            variant="count"
            count={unread}
            max={9}
            ping={unread > 0}
            // Pushed out past the icon's corner and a size down, so it marks the bell instead of covering it.
            className="-right-2.5 -top-2 h-4 min-w-4 px-1 text-[10px]"
          >
            <Bell className="size-4" />
          </NotificationBadge>
        </Button>
      </PopoverTrigger>

      <PopoverContent align="end" className="w-[22rem] p-0">
        <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
          <span className="text-sm font-semibold">Notifications</span>
          {items.length > 0 && (
            <Button variant="ghost" size="icon-sm" onClick={() => void clearAll()} aria-label="Clear all notifications">
              <Trash2 className="size-3.5" />
            </Button>
          )}
        </div>

        <div className="max-h-[24rem] overflow-y-auto">
          {loading ? (
            <div className="space-y-3 p-4">
              {[0, 1, 2].map((i) => (
                <div key={i} className="skeleton h-12 rounded-lg" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <Bell className="mx-auto size-8 text-muted-foreground/40" />
              <p className="mt-3 text-sm font-medium">You&apos;re all caught up</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Job results and render updates land here.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((item) => {
                const Icon = LEVEL_ICON[item.level];
                const content = (
                  <div className="flex gap-3 px-4 py-3 transition-colors hover:bg-accent/50">
                    <Icon className={cn('mt-0.5 size-4 shrink-0', LEVEL_COLOR[item.level])} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium leading-snug">{item.title}</p>
                      {item.body && (
                        <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{item.body}</p>
                      )}
                      <p className="mt-1 text-[11px] text-muted-foreground/70">
                        {formatRelativeTime(item.createdAt)}
                      </p>
                    </div>
                    {!item.readAt && <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" />}
                  </div>
                );

                return (
                  <li key={item.id}>
                    {item.href ? (
                      <Link href={item.href} onClick={() => setOpen(false)} className="block">
                        {content}
                      </Link>
                    ) : (
                      content
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
