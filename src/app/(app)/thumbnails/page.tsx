import type { Metadata } from 'next';
import { ThumbnailsView } from '@/features/thumbnails/thumbnails-view';

export const metadata: Metadata = { title: 'Thumbnails' };

export default function ThumbnailsPage() {
  return <ThumbnailsView />;
}
