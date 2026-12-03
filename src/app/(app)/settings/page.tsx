import type { Metadata } from 'next';
import { SettingsView } from '@/features/settings/settings-view';
import { env } from '@/lib/env';

export const metadata: Metadata = { title: 'Settings' };

export default function SettingsPage() {
  return <SettingsView canSignOut={!env.SINGLE_USER} />;
}
