import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { env } from '@/lib/env';
import { getCapabilities } from '@/ai/registry';
import { AppShell } from '@/components/layout/app-shell';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect('/login');

  // Read once here rather than in every page: it is cached for 30s server-side.
  const capabilities = await getCapabilities();

  // The phone app opens the full tools inside itself and brings its own bar and Back.
  const embedded = ((await headers()).get('user-agent') ?? '').includes('ClipForgeApp/');

  return (
    <AppShell
      embedded={embedded}
      user={{
        id: user.id,
        name: user.name,
        email: user.email,
        avatarColor: user.avatarColor,
      }}
      capabilities={capabilities}
      canSignOut={!env.SINGLE_USER}
    >
      {children}
    </AppShell>
  );
}
