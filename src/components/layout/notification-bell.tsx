'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { AlertTriangle, Bell, Check, Info, Trash2 } from 'lucide-react';
import { Gem, Pip } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { api } from '@/lib/client/api';
import { formatRelativeTime } from '@/lib/utils';

interface NotificationRow {
  id: string;
  level: 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR';
  title: string;
  body: string;
  href: string | null;
  readAt: string | null;
  createdAt: string;
}

const LEVEL = {
  INFO: { icon: Info, hue: 252 },
  SUCCESS: { icon: Check, hue: 158 },
  WARNING: { icon: AlertTriangle, hue: 72 },
  ERROR: { icon: AlertTriangle, hue: 22 },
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
              action: href ? { label: 'Abrir', onClick: () => router.push(href) } : undefined,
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
        <Button variant="ghost" size="icon" className="relative" aria-label={`Avisos${unread ? `, ${unread} novos` : ''}`}>
          <Bell />
          {unread > 0 && <span className="absolute right-2.5 top-2.5 size-2.5 rounded-full bg-[oklch(0.74_0.15_28)] ring-2 ring-background" aria-hidden />}
        </Button>
      </PopoverTrigger>

      <PopoverContent align="end" collisionPadding={12} className="w-[min(24rem,calc(100vw-1.5rem))] p-2">
        <div className="flex items-center justify-between py-1 pl-3 pr-1">
          <span className="text-[17px] font-semibold tracking-[-0.015em]">Avisos</span>
          {items.length > 0 && (
            <Button variant="ghost" size="icon-sm" onClick={() => void clearAll()} aria-label="Limpar todos os avisos">
              <Trash2 className="size-4" />
            </Button>
          )}
        </div>

        <div className="max-h-[min(28rem,60dvh)] overflow-y-auto">
          {loading ? (
            <div className="space-y-2 p-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="skeleton h-14 rounded-xl" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="px-6 pb-8 pt-6 text-center">
              <Pip size={64} className="mx-auto" />
              <p className="mt-3 text-[17px] font-semibold">Tudo em dia</p>
              <p className="mt-1 text-[13px] leading-[18px] text-muted-foreground">Resultados de análises, renders e posts chegam aqui.</p>
            </div>
          ) : (
            <ul className="space-y-0.5">
              {items.map((item) => {
                const { icon, hue } = LEVEL[item.level];
                const content = (
                  <span className="flex gap-3 rounded-xl px-2.5 py-2.5 transition-colors hover:bg-foreground/[0.06]">
                    <Gem icon={icon} hue={hue} size={36} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-medium leading-5">{item.title}</span>
                      {item.body && <span className="mt-0.5 line-clamp-2 text-[13px] leading-[18px] text-muted-foreground">{item.body}</span>}
                      <span className="mt-0.5 block text-[12px] text-foreground/50">{formatRelativeTime(item.createdAt)}</span>
                    </span>
                    {!item.readAt && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-label="Novo" />}
                  </span>
                );
                return (
                  <li key={item.id}>
                    {item.href ? (
                      <Link href={item.href} onClick={() => setOpen(false)} className="block rounded-xl">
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
