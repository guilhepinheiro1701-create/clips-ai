import type { Metadata } from 'next';
import { RivalsView } from '@/features/rivals/rivals-view';

export const metadata: Metadata = { title: 'Concorrentes' };

export default async function RivalsPage({ searchParams }: { searchParams: Promise<{ rival?: string }> }) {
  return <RivalsView open={(await searchParams).rival ?? null} />;
}
