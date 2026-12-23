import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LumiView } from '@/features/lumi/lumi-view';

export const metadata: Metadata = { title: 'Lumi' };

export default function LumiPage() {
  return <Suspense><LumiView /></Suspense>;
}
