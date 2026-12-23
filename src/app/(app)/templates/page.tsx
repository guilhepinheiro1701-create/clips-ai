import type { Metadata } from 'next';
import { TemplatesView } from '@/features/templates/templates-view';

export const metadata: Metadata = { title: 'Estilos de legenda' };

export default function TemplatesPage() {
  return <TemplatesView />;
}
