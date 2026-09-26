import type { Metadata } from 'next';
import { getCurrentUser } from '@/lib/auth';
import { DashboardView } from '@/features/dashboard/dashboard-view';

export const metadata: Metadata = { title: 'Home' };

export default async function DashboardPage() {
  // The layout has already turned away anyone signed out.
  const user = await getCurrentUser();
  return <DashboardView firstName={user?.name.split(' ')[0] ?? ''} />;
}
