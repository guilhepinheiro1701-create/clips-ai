import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowRight, Captions, Crop, Sparkles, Waves } from 'lucide-react';
import { getCurrentUser } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/layout/logo';

export default async function LandingPage() {
  // Signed-in users have no use for the marketing page.
  const user = await getCurrentUser();
  if (user) redirect('/dashboard');

  return (
    <div className="relative min-h-dvh overflow-hidden">
      <div className="absolute inset-0 bg-grid opacity-30" aria-hidden />
      <div className="pointer-events-none absolute -top-40 left-1/2 size-[36rem] -translate-x-1/2 rounded-full bg-primary/20 blur-[120px]" aria-hidden />

      <header className="relative mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <Logo />
        <nav className="flex items-center gap-2">
          <Button asChild variant="ghost" size="sm">
            <Link href="/login">Sign in</Link>
          </Button>
          <Button asChild variant="gradient" size="sm">
            <Link href="/signup">Get started</Link>
          </Button>
        </nav>
      </header>

      <main className="relative mx-auto max-w-6xl px-6 pb-24 pt-16 sm:pt-24">
        <div className="mx-auto max-w-3xl text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-muted-foreground">
            <Sparkles className="size-3 text-primary" />
            Automatic clipping, reframing and captions
          </span>

          <h1 className="mt-6 text-4xl font-semibold leading-[1.1] tracking-tight sm:text-6xl">
            Turn long videos into
            <br />
            <span className="text-brand-gradient">clips worth posting.</span>
          </h1>

          <p className="mx-auto mt-6 max-w-xl text-base leading-relaxed text-muted-foreground">
            Upload a podcast, interview or talk. ClipForge transcribes it, scores every possible moment,
            keeps the ones that stand alone, crops them vertically around whoever is speaking, and burns
            in captions you can restyle.
          </p>

          <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Button asChild variant="gradient" size="lg">
              <Link href="/signup">
                Start free
                <ArrowRight className="size-4" />
              </Link>
            </Button>
            <Button asChild variant="outline" size="lg">
              <Link href="/login">Sign in</Link>
            </Button>
          </div>

          <p className="mt-4 text-xs text-muted-foreground">
            No card required · Works without any AI keys in demo mode
          </p>
        </div>

        <div className="mx-auto mt-20 grid max-w-5xl gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              icon: Waves,
              title: 'Finds the moments',
              body: 'Thirteen scored signals — hook, payoff, emotion, self-containment — not a fixed grid.',
            },
            {
              icon: Crop,
              title: 'Reframes vertically',
              body: 'The crop tracks the subject with smoothed keyframes instead of centring blindly.',
            },
            {
              icon: Captions,
              title: 'Captions that pop',
              body: 'Word-level timings drive karaoke, highlights and seven presets you can edit.',
            },
            {
              icon: Sparkles,
              title: 'Titles and hashtags',
              body: 'Every clip arrives with a title, hook, description and tags — all regenerable.',
            },
          ].map(({ icon: Icon, title, body }) => (
            <div key={title} className="rounded-xl border border-border bg-card/60 p-5 backdrop-blur-sm">
              <Icon className="size-5 text-primary" />
              <h3 className="mt-3 text-sm font-semibold">{title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{body}</p>
            </div>
          ))}
        </div>

        <div className="mx-auto mt-20 max-w-3xl rounded-2xl border border-border bg-card/60 p-8 text-center backdrop-blur-sm">
          <h2 className="text-xl font-semibold tracking-tight">How it works</h2>
          <ol className="mt-6 grid gap-4 text-left sm:grid-cols-3">
            {[
              ['Upload', 'Drop in an MP4, MOV, MKV or WebM — or paste a direct link.'],
              ['Analyse', 'Watch each pipeline stage complete, with real progress and logs.'],
              ['Edit and export', 'Trim, restyle, re-frame, render, download.'],
            ].map(([step, body], i) => (
              <li key={step} className="rounded-xl border border-border bg-background/60 p-4">
                <span className="text-xs font-semibold text-primary">Step {i + 1}</span>
                <h3 className="mt-1 text-sm font-semibold">{step}</h3>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{body}</p>
              </li>
            ))}
          </ol>
        </div>
      </main>

      <footer className="relative border-t border-border py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-6 text-xs text-muted-foreground sm:flex-row">
          <Logo showWordmark />
          <p>Self-hosted, open architecture. Bring your own AI provider or run it entirely offline.</p>
        </div>
      </footer>
    </div>
  );
}
