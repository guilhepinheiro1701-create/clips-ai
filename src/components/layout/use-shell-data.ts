'use client';

/** What the sidebar and the dock show about the rest of the app: the latest projects and how many clips wait. */
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { api } from '@/lib/client/api';
import type { ProjectCardData } from '@/features/projects/project-card';
import type { ReviewItem } from '@/features/review/types';

const EVERY = 20_000;

export function useShellData(on: boolean) {
  const [projects, setProjects] = useState<ProjectCardData[]>([]);
  const [waiting, setWaiting] = useState(0);
  const pathname = usePathname();

  useEffect(() => {
    if (!on) return;
    let gone = false;
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      const [p, r] = await Promise.all([
        api.get<{ items: ProjectCardData[] }>('/api/projects?pageSize=12').catch(() => null),
        api.get<{ items: ReviewItem[] }>('/api/review').catch(() => null),
      ]);
      if (gone) return;
      if (p) setProjects(p.items);
      if (r) setWaiting(r.items.filter((i) => i.status === 'pending').length);
    };
    void load();
    const timer = setInterval(() => void load(), EVERY);
    return () => {
      gone = true;
      clearInterval(timer);
    };
    // The route is a trigger: a new or deleted project shows as soon as the page changes.
  }, [on, pathname]);

  return { projects, waiting };
}
