import Link from 'next/link';
import { redirect } from 'next/navigation';
import { FileVideo, Rocket, SlidersHorizontal } from 'lucide-react';
import { getCurrentUser } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/layout/logo';
import { FlickeringGrid } from '@/components/magicui/flickering-grid';
import { RetroGrid } from '@/components/magicui/retro-grid';
import { MagicCard } from '@/components/magicui/magic-card';
import { BlurFade } from '@/components/magicui/blur-fade';
import { LandingCta, LandingHero, LandingStats } from '@/features/landing/landing-hero';
import { FeatureBento } from '@/features/landing/feature-bento';

const STEPS = [
  {
    icon: FileVideo,
    title: 'Bring a long video',
    body: 'Upload an MP4, MOV, MKV or WebM, or paste a YouTube, Twitch or Vimeo link.',
  },
  {
    icon: SlidersHorizontal,
    title: 'Watch it get analysed',
    body: 'Transcription, scoring, reframing and captions — each stage with real progress and logs.',
  },
  {
    icon: Rocket,
    title: 'Edit, render, post',
    body: 'Trim, restyle, switch layouts, cut pauses, then render a file you can post.',
  },
];

export default async function LandingPage() {
  // Signed-in users have no use for the marketing page.
  const user = await getCurrentUser();
  if (user) redirect('/dashboard');

  return (
    <div className="relative min-h-dvh overflow-x-hidden bg-background">
      {/* Hero backdrop: a slow flicker, faded out towards the edges. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[46rem] [mask-image:radial-gradient(ellipse_at_top,#000_20%,transparent_70%)]" aria-hidden>
        <FlickeringGrid className="absolute inset-0" squareSize={4} gridGap={6} color="#737373" maxOpacity={0.25} flickerChance={0.08} />
      </div>
      <div className="pointer-events-none absolute -top-40 left-1/2 size-[40rem] -translate-x-1/2 rounded-full bg-primary/20 blur-[140px]" aria-hidden />

      <header className="sticky top-0 z-40 border-b border-transparent backdrop-blur-md supports-[backdrop-filter]:bg-background/60">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Logo />
          <nav className="flex items-center gap-1">
            <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex">
              <Link href="#features">Features</Link>
            </Button>
            <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex">
              <Link href="#how">How it works</Link>
            </Button>
            <Button asChild variant="ghost" size="sm">
              <Link href="/login">Sign in</Link>
            </Button>
            <Button asChild variant="gradient" size="sm" className="rounded-full px-4">
              <Link href="/signup">Get started</Link>
            </Button>
          </nav>
        </div>
      </header>

      <main className="relative">
        <LandingHero />
        <LandingStats />

        <section id="features" className="mx-auto max-w-6xl scroll-mt-24 px-6 py-16">
          <BlurFade inView>
            <div className="mx-auto mb-10 max-w-2xl text-center">
              <p className="text-sm font-semibold text-primary">Everything a clip needs</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
                From the long version to the post, in one pass.
              </h2>
            </div>
          </BlurFade>
          <FeatureBento />
        </section>

        <section id="how" className="mx-auto max-w-6xl scroll-mt-24 px-6 py-16">
          <BlurFade inView>
            <h2 className="text-center text-3xl font-semibold tracking-tight sm:text-4xl">How it works</h2>
          </BlurFade>
          <ol className="mt-10 grid gap-5 md:grid-cols-3">
            {STEPS.map(({ icon: Icon, title, body }, i) => (
              <BlurFade key={title} delay={0.1 * i} inView>
                <li className="h-full list-none">
                  <MagicCard className="h-full rounded-2xl border border-border p-6" gradientColor="hsl(var(--foreground) / 0.07)">
                    <div className="flex items-center gap-3">
                      <span className="grid size-10 place-items-center rounded-xl bg-primary/10 text-primary">
                        <Icon className="size-5" />
                      </span>
                      <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Step {i + 1}</span>
                    </div>
                    <h3 className="mt-4 text-lg font-semibold">{title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
                  </MagicCard>
                </li>
              </BlurFade>
            ))}
          </ol>
        </section>

        <section className="relative mx-auto my-16 max-w-6xl overflow-hidden rounded-3xl border border-border px-6 py-20 text-center">
          <RetroGrid className="opacity-60" />
          <div className="relative">
            <h2 className="text-balance text-3xl font-semibold tracking-tight sm:text-5xl">Your next week of posts is in that video.</h2>
            <p className="mx-auto mt-4 max-w-xl text-muted-foreground">Free to start. Self-hosted. Bring your own AI provider or run it entirely offline.</p>
            <div className="mt-8">
              <LandingCta />
            </div>
          </div>
        </section>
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
