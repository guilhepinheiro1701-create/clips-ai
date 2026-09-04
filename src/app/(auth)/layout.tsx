import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { Logo } from '@/components/layout/logo';

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  // Already signed in? There is nothing to do on these pages.
  const user = await getCurrentUser();
  if (user) redirect('/dashboard');

  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <Link href="/" className="w-fit rounded-md focus-visible:ring-2 focus-visible:ring-ring">
          <Logo />
        </Link>
        <div className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-sm">{children}</div>
        </div>
      </div>

      {/* Marketing panel — hidden on small screens where it would just push the form down. */}
      <aside className="relative hidden overflow-hidden border-l border-border bg-surface lg:block">
        <div className="absolute inset-0 bg-grid opacity-40" aria-hidden />
        <div
          className="absolute -right-24 -top-24 size-96 rounded-full bg-primary/20 blur-3xl"
          aria-hidden
        />
        <div
          className="absolute -bottom-32 -left-16 size-96 rounded-full bg-cyan-500/10 blur-3xl"
          aria-hidden
        />

        <div className="relative flex h-full flex-col justify-center px-14">
          <h2 className="max-w-md text-3xl font-semibold leading-tight tracking-tight">
            One long video in.
            <br />
            <span className="text-brand-gradient">A week of shorts out.</span>
          </h2>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-muted-foreground">
            ClipForge transcribes your video, scores every moment on thirteen signals, picks the ones worth
            posting, reframes them vertically around whoever is speaking, and burns in captions.
          </p>

          <dl className="mt-10 grid max-w-md grid-cols-2 gap-6">
            {[
              ['13-factor scoring', 'Every clip explains why it was picked.'],
              ['Subject tracking', 'The crop follows the speaker, frame by frame.'],
              ['Real rendering', 'ffmpeg output you can post, not a preview.'],
              ['Full editor', 'Trim, restyle captions and re-frame by hand.'],
            ].map(([title, body]) => (
              <div key={title}>
                <dt className="text-sm font-medium">{title}</dt>
                <dd className="mt-1 text-xs leading-relaxed text-muted-foreground">{body}</dd>
              </div>
            ))}
          </dl>
        </div>
      </aside>
    </div>
  );
}
