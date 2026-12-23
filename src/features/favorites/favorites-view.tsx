'use client';

/** Favoritos: the starred clips of every project, newest star first. Claude marks them too, over MCP. */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Star } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { PageHeader } from '@/components/common/page-header';
import { Button } from '@/components/ui/button';
import { ClipCardSkeleton } from '@/components/ui/skeleton';
import { ClipCard } from '@/features/projects/clip-card';
import { api } from '@/lib/client/api';
import { count } from '@/lib/words';
import type { ClipDto } from '@/services/clips';

export const CLIP_GRID = 'grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5';

export function FavoritesView() {
  const [clips, setClips] = useState<ClipDto[] | null>(null);
  const load = useCallback(async () => {
    const r = await api.get<{ items: ClipDto[] }>('/api/clips?favorites=true&sort=favorited&pageSize=100').catch(() => ({ items: [] }));
    // A clip that lost its star on the card drops out here at the next load.
    setClips(r.items.filter((c) => c.favorite));
  }, []);
  useEffect(() => void load(), [load]);

  return (
    <div className="space-y-5">
      <PageHeader title="Favoritos" description={clips?.length ? count(clips.length, 'clipe') : 'Os clipes com estrela, de todos os projetos'} />
      {clips === null ? (
        <div className={CLIP_GRID}>{Array.from({ length: 5 }, (_, i) => <ClipCardSkeleton key={i} />)}</div>
      ) : clips.length === 0 ? (
        <EmptyState icon={Star} title="Nenhum favorito ainda" description="Abra um projeto e toque na estrela dos clipes que quer guardar aqui." action={<Button asChild variant="outline"><Link href="/projects">Ver projetos</Link></Button>} />
      ) : (
        <div className={CLIP_GRID}>
          {clips.map((clip) => <ClipCard key={clip.id} clip={clip} onChanged={() => void load()} onDeleted={(id) => setClips((prev) => prev?.filter((c) => c.id !== id) ?? null)} />)}
        </div>
      )}
    </div>
  );
}
