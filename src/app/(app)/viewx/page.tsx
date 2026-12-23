import type { Metadata } from 'next';
import { ViewxView } from '@/features/viewx/viewx-view';

export const metadata: Metadata = { title: 'Viewx' };

export default function ViewxPage() {
  return <ViewxView />;
}
