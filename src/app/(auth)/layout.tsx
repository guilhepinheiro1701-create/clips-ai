import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Pip } from '@/components/glass';
import { HUE, lit } from '@/components/glass/hues';
import { Room } from '@/components/layout/room';
import { getCurrentUser } from '@/lib/auth';

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  // Already signed in? There is nothing to do on these pages.
  if (await getCurrentUser()) redirect('/dashboard');

  return (
    <main style={lit(HUE.home)} className="relative isolate grid min-h-dvh place-items-center px-5 py-10">
      <Room />
      <div className="w-full max-w-[400px]">
        <Link href="/" aria-label="ClipForge, página inicial" className="mx-auto block w-fit rounded-full"><Pip size={84} /></Link>
        {children}
      </div>
    </main>
  );
}
