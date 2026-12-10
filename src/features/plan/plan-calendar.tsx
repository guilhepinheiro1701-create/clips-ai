'use client';

/**
 * A month of the plan: each day shows how many videos went out or are queued
 * against the day's quota (the cell's shade grows with the count, one grey
 * ramp), and a flag on the days a campaign ends. Clicking a day opens its
 * detail in a side sheet.
 */
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Flag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { CAMPAIGNS, DAILY_SLOTS } from './plan-data';
import { PLATFORM_SHORT, TZ, postDay, postTime, type PlanPost } from './plan-posts';

const WEEKDAYS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];

/** Monday-first weeks covering the month of `anchor` (a YYYY-MM-01 key). */
function monthGrid(year: number, month: number) {
  const first = new Date(Date.UTC(year, month, 1, 12));
  const lead = (first.getUTCDay() + 6) % 7;
  const daysIn = new Date(Date.UTC(year, month + 1, 0, 12)).getUTCDate();
  const cells: Array<string | null> = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= daysIn; d++) cells.push(`${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}

export function quotaOn(key: string) {
  return CAMPAIGNS.filter((c) => c.start <= key && c.end >= key);
}

export function PlanCalendar({ posts, today }: { posts: PlanPost[] | null; today: string }) {
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [y, m] = today.split('-').map(Number) as [number, number];
  const year = y + Math.floor((m - 1 + offset) / 12);
  const month = (((m - 1 + offset) % 12) + 12) % 12;
  const cells = useMemo(() => monthGrid(year, month), [year, month]);

  const byDay = useMemo(() => {
    const map = new Map<string, PlanPost[]>();
    for (const p of posts ?? []) {
      const k = postDay(p);
      if (!k) continue;
      map.set(k, [...(map.get(k) ?? []), p]);
    }
    return map;
  }, [posts]);
  /** Distinct clips per day: one video goes to three networks but counts once against the quota. */
  const videos = (k: string) => new Set((byDay.get(k) ?? []).map((p) => p.clipId ?? p.id)).size;
  const max = Math.max(1, ...cells.filter(Boolean).map((k) => videos(k!)));

  const title = new Date(Date.UTC(year, month, 15)).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const detail = open ? { posts: (byDay.get(open) ?? []).sort((a, b) => (postTime(a) ?? '').localeCompare(postTime(b) ?? '')), quota: quotaOn(open), ends: CAMPAIGNS.filter((c) => c.end === open) } : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium capitalize">{title}</span>
        <div className="flex items-center gap-0.5">
          <Button size="icon-sm" variant="ghost" onClick={() => setOffset((o) => o - 1)} aria-label="Mês anterior">
            <ChevronLeft className="size-4" />
          </Button>
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setOffset(0)} disabled={offset === 0}>
            Hoje
          </Button>
          <Button size="icon-sm" variant="ghost" onClick={() => setOffset((o) => o + 1)} aria-label="Próximo mês">
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[10px] uppercase tracking-wide text-muted-foreground">
        {WEEKDAYS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1" role="grid" aria-label={`Calendário de ${title}`}>
        {cells.map((k, i) => {
          if (!k) return <span key={`x${i}`} aria-hidden />;
          const count = videos(k);
          const quota = quotaOn(k).reduce((n, c) => n + c.perDay, 0);
          const ends = CAMPAIGNS.filter((c) => c.end === k);
          const past = k < today;
          // Capped low so the day's own text stays readable on top, in both themes.
          const fill = count ? 0.08 + (count / max) * 0.22 : 0;
          return (
            <button
              key={k}
              type="button"
              onClick={() => setOpen(k)}
              aria-label={`${k}: ${count} de ${quota} vídeos${ends.length ? `, fim de ${ends.map((c) => c.name).join(' e ')}` : ''}`}
              className={cn(
                'relative flex aspect-square min-h-11 flex-col items-start justify-between rounded-md border border-transparent p-1.5 text-left transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] sm:aspect-[5/4]',
                quota === 0 && 'opacity-40',
                past && 'text-muted-foreground',
                k === today && 'border-foreground/60',
              )}
              style={{ backgroundColor: fill ? `hsl(var(--foreground) / ${fill})` : 'hsl(var(--muted) / 0.45)' }}
            >
              <span className="flex w-full items-center justify-between text-xs font-medium tabular-nums">
                {Number(k.slice(8))}
                {ends.length > 0 && <Flag className="size-3 text-warning" aria-hidden />}
              </span>
              {quota > 0 && (
                <span className="w-full">
                  <span className="block text-[10px] tabular-nums text-muted-foreground">
                    {count}/{quota}
                  </span>
                  <span className="mt-0.5 block h-1 w-full overflow-hidden rounded-full bg-foreground/10">
                    <span className="block h-full rounded-full bg-foreground/70" style={{ width: `${Math.min(100, (count / quota) * 100)}%` }} />
                  </span>
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-muted" /> sem posts
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ backgroundColor: 'hsl(var(--foreground) / 0.3)' }} /> mais vídeos
        </span>
        <span className="flex items-center gap-1.5">
          <Flag className="size-3 text-warning" /> fim de campanha
        </span>
        <span>barra = vídeos / cota do dia</span>
      </div>

      <Sheet open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          {open && detail && (
            <>
              <SheetHeader>
                <SheetTitle className="capitalize">
                  {new Date(`${open}T12:00:00-03:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', timeZone: TZ })}
                </SheetTitle>
                <SheetDescription>
                  {videos(open)} de {detail.quota.reduce((n, c) => n + c.perDay, 0)} vídeos · horários {DAILY_SLOTS.join(' · ')}
                </SheetDescription>
              </SheetHeader>
              <div className="flex flex-col gap-5 px-4 pb-6">
                {detail.ends.length > 0 && (
                  <p className="flex items-center gap-2 rounded-md bg-warning/10 p-2 text-xs text-warning">
                    <Flag className="size-3.5" /> Último dia: {detail.ends.map((c) => c.name).join(', ')}
                  </p>
                )}
                <section className="flex flex-col gap-2">
                  <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Cota por campanha</h3>
                  {detail.quota.length ? (
                    detail.quota.map((c) => (
                      <div key={c.slug} className="flex items-center justify-between text-sm">
                        <span>{c.name}</span>
                        <Badge variant={c.status === 'reduced' ? 'warning' : 'muted'}>{c.perDay}/dia</Badge>
                      </div>
                    ))
                  ) : (
                    <p className="text-sm text-muted-foreground">Nenhuma campanha neste dia.</p>
                  )}
                </section>
                <section className="flex flex-col gap-2">
                  <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Posts</h3>
                  {detail.posts.length ? (
                    <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
                      {detail.posts.map((p) => (
                        <li key={p.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                          <span className="w-11 shrink-0 tabular-nums text-muted-foreground">{postTime(p) ?? '--:--'}</span>
                          <span className="w-6 shrink-0 text-[11px] font-semibold">{PLATFORM_SHORT[p.platform] ?? p.platform}</span>
                          <span className="min-w-0 flex-1 truncate">{p.clipTitle ?? 'Clip'}</span>
                          <Badge variant={p.status === 'published' ? 'success' : p.status === 'failed' ? 'destructive' : 'muted'}>{p.status === 'published' ? 'no ar' : p.status === 'failed' ? 'falhou' : 'agendado'}</Badge>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">Nada postado ou agendado.</p>
                  )}
                </section>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

