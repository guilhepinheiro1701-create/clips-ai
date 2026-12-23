import type { Metadata } from 'next';
import { PlanView } from '@/features/plan/plan-view';

export const metadata: Metadata = { title: 'Agenda' };

export default function PlanPage() {
  return <PlanView />;
}
