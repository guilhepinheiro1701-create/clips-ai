import type { Metadata } from 'next';
import { BrandKitView } from '@/features/brand/brand-kit-view';

export const metadata: Metadata = { title: 'Brand Kit' };

export default function BrandKitPage() {
  return <BrandKitView />;
}
