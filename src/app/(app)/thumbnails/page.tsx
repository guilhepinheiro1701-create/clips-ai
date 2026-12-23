import type { Metadata } from 'next';
import { ThumbnailsView } from '@/features/thumbnails/thumbnails-view';

export const metadata: Metadata = { title: 'Capas' };

export default function ThumbnailsPage() {
  return <ThumbnailsView />;
}
