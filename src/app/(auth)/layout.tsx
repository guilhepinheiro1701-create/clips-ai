import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { Logo } from '@/components/layout/logo';
import { DotPattern } from '@/components/magicui/dot-pattern';
import { ShineBorder } from '@/components/magicui/shine-border';
import { AuthShowcase } from '@/features/auth/auth-showcase';

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  // Already signed in? There is nothing to do on these pages.
  const user = await getCurrentUser();
  if (user) redirect('/dashboard');

  return (
    <div className="grid min-h-dvh bg-background lg:grid-cols-2">
      <div className="relative flex flex-col px-6 py-8 sm:px-12">
        <DotPattern className="text-muted-foreground/30 [mask-image:radial-gradient(420px_circle_at_center,white,transparent)]" />
        <Link href="/" className="relative w-fit rounded-md focus-visible:ring-2 focus-visible:ring-ring">
          <Logo />
        </Link>
        <div className="relative flex flex-1 items-center justify-center py-10">
          <div className="relative w-full max-w-sm overflow-hidden rounded-2xl border border-border bg-card/80 p-7 shadow-2xl shadow-primary/5 backdrop-blur">
            <ShineBorder shineColor={['hsl(var(--foreground))', 'hsl(var(--muted-foreground))', 'hsl(var(--border))']} duration={12} />
            {children}
          </div>
        </div>
      </div>

      {/* Hidden on small screens, where it would only push the form down. */}
      <AuthShowcase />
    </div>
  );
}
