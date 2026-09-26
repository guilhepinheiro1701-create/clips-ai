'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { AnimatedShinyText } from '@/components/magicui/animated-shiny-text';
import { WordRotate } from '@/components/magicui/word-rotate';
import { ShimmerButton } from '@/components/magicui/shimmer-button';
import { InteractiveHoverButton } from '@/components/magicui/interactive-hover-button';
import { BlurFade } from '@/components/magicui/blur-fade';
import { BorderBeam } from '@/components/magicui/border-beam';
import { NumberTicker } from '@/components/magicui/number-ticker';
import { RainbowButton } from '@/components/magicui/rainbow-button';
import { PipelineBeam } from './pipeline-beam';

export const BRAND_BG = 'linear-gradient(135deg, hsl(255 86% 62%) 0%, hsl(268 84% 58%) 55%, hsl(200 90% 52%) 100%)';

function useGo() {
  const router = useRouter();
  useEffect(() => {
    router.prefetch('/signup');
    router.prefetch('/login');
  }, [router]);
  return (href: string) => router.push(href);
}

export function LandingHero() {
  const go = useGo();
  return (
    <section className="relative mx-auto max-w-6xl px-6 pb-10 pt-14 text-center sm:pt-20">
      <BlurFade delay={0.05} inView>
        <Link
          href="#features"
          className="group mx-auto inline-flex items-center rounded-full border border-border bg-surface/80 text-xs backdrop-blur transition-colors hover:bg-accent"
        >
          <AnimatedShinyText className="inline-flex items-center gap-1 px-3 py-1 transition ease-out hover:text-foreground">
            ✨ New: jump cuts, facecam layouts and clean audio
            <ChevronRight className="size-3 transition-transform duration-300 group-hover:translate-x-0.5" />
          </AnimatedShinyText>
        </Link>
      </BlurFade>

      <BlurFade delay={0.15} inView>
        <h1 className="mx-auto mt-7 max-w-4xl text-balance text-4xl font-semibold leading-[1.05] tracking-tight sm:text-6xl lg:text-7xl">
          Turn long videos into
          <WordRotate
            className="text-brand-gradient pb-2"
            duration={2600}
            words={['clips worth posting.', 'Shorts.', 'Reels.', 'TikToks.']}
          />
        </h1>
      </BlurFade>

      <BlurFade delay={0.25} inView>
        <p className="mx-auto mt-5 max-w-2xl text-balance text-base leading-relaxed text-muted-foreground sm:text-lg">
          Drop in a podcast, a stream or a talk. ClipForge transcribes it, scores every moment, keeps the ones
          that stand on their own, frames them vertically around whoever is speaking, and burns in captions you
          can restyle.
        </p>
      </BlurFade>

      <BlurFade delay={0.35} inView>
        <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <ShimmerButton
            onClick={() => go('/signup')}
            background={BRAND_BG}
            shimmerColor="#ffffff"
            borderRadius="9999px"
            className="gap-2 px-7 py-3 text-sm font-semibold shadow-xl shadow-primary/30"
          >
            Start free
            <ArrowRight className="size-4" />
          </ShimmerButton>
          <InteractiveHoverButton onClick={() => go('/login')} className="text-sm">
            Sign in
          </InteractiveHoverButton>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">No card required · Runs without any AI keys in demo mode</p>
      </BlurFade>

      <BlurFade delay={0.45} inView>
        <div className="relative mx-auto mt-14 max-w-3xl overflow-hidden rounded-3xl border border-border bg-card/60 shadow-2xl shadow-primary/10 backdrop-blur">
          <PipelineBeam />
          <BorderBeam size={180} duration={10} colorFrom="hsl(255 86% 62%)" colorTo="hsl(190 90% 50%)" />
        </div>
      </BlurFade>
    </section>
  );
}

/** Facts about the product, not claims about its users. */
const STATS = [
  { value: 14, label: 'signals scored per moment' },
  { value: 7, label: 'caption styles, all editable' },
  { value: 3, label: 'aspect ratios per clip' },
  { value: 14, label: 'LUFS: every clip plays at the same level', prefix: '−' },
];

export function LandingStats() {
  return (
    <section className="mx-auto grid max-w-5xl grid-cols-2 gap-6 px-6 py-12 md:grid-cols-4">
      {STATS.map((s, i) => (
        <BlurFade key={s.label} delay={0.1 * i} inView className="text-center">
          <p className="text-4xl font-semibold tracking-tight sm:text-5xl">
            {s.prefix}
            <NumberTicker value={s.value} />
          </p>
          <p className="mt-2 text-sm text-muted-foreground">{s.label}</p>
        </BlurFade>
      ))}
    </section>
  );
}

export function LandingCta() {
  return (
    <RainbowButton asChild size="lg" className="h-12 rounded-full px-8 text-base">
      <Link href="/signup">
        Create your first clip
        <ArrowRight className="ml-1 size-4" />
      </Link>
    </RainbowButton>
  );
}
