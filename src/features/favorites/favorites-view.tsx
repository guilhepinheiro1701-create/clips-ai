'use client';

/**
 * Favoritos: the clips marked with a star, from every project, newest
 * favorite first. The place to find the cuts picked for posting without
 * hunting through each project (Claude marks them too, over MCP).
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Star } from 'lucide-react';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState } from '@/components/common/empty-state';
import { ClipCardSkeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/client/api';
import { ClipCard } from '@/features/projects/clip-card';
import type { ClipDto } from '@/services/clips';

export function FavoritesView() {
  const [clips, setClips] = useState<ClipDto[] | null>(null);

  const load = useCallback(async () => {
    const r = await api.get<{ items: ClipDto[] }>('/api/clips?favorites=true&sort=favorited&pageSize=100');
    // A clip un-starred on its card drops out here at the next load.
    setClips(r.items.filter((c) => c.favorite));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Favoritos"
        description="The clips you starred, from every project, ready to finish and post."
      />
      {clips === null ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <ClipCardSkeleton key={i} />
          ))}
        </div>
      ) : clips.length === 0 ? (
        <EmptyState
          icon={Star}
          title="No favorites yet"
          description="Open a project and tap the star on the clips you want to keep here."
          action={
            <Button asChild variant="outline">
              <Link href="/projects">Go to projects</Link>
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {clips.map((clip) => (
            <ClipCard
              key={clip.id}
              clip={clip}
              onChanged={() => void load()}
              onDeleted={(id) => setClips((prev) => (prev ? prev.filter((c) => c.id !== id) : prev))}
            />
          ))}
        </div>
      )}
    </div>
  );
}
