import type { Metadata } from 'next';
import { PlanView } from '@/features/plan/plan-view';

export const metadata: Metadata = { title: 'Plano' };

export default function PlanPage() {
  return <PlanView />;
}
