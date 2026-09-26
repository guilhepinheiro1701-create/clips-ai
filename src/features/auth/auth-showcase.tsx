'use client';

/**
 * The panel beside the sign-in form: what happens to a video, as a feed of the
 * pipeline's own stage messages arriving one by one.
 */
import { AudioLines, Captions, CheckCircle2, Crop, Gamepad2, Mic, Scissors, Sparkles } from 'lucide-react';
import { AnimatedList } from '@/components/magicui/animated-list';
import { FlickeringGrid } from '@/components/magicui/flickering-grid';
import { Meteors } from '@/components/magicui/meteors';
import { TextAnimate } from '@/components/magicui/text-animate';

const EVENTS = [
  { icon: Mic, title: 'Transcribed', body: '1,284 words with word-level timing' },
  { icon: Sparkles, title: 'Scored every moment', body: '14 signals, best 8 kept' },
  { icon: Gamepad2, title: 'Found a facecam', body: 'Split layout: cam on top, game below' },
  { icon: Crop, title: 'Reframed to 9:16', body: 'Following whoever is speaking' },
  { icon: Captions, title: 'Captions burned in', body: 'Karaoke style, keywords highlighted' },
  { icon: Scissors, title: 'Cut 11 pauses', body: '38.2s → 31.9s' },
  { icon: AudioLines, title: 'Levelled to −14 LUFS', body: 'Same volume as the rest of the feed' },
];

export function AuthShowcase() {
  return (
    <aside className="relative hidden overflow-hidden border-l border-border bg-surface lg:block">
      <FlickeringGrid className="absolute inset-0 [mask-image:radial-gradient(ellipse_at_center,#000_30%,transparent_75%)]" squareSize={4} gridGap={6} color="#8b5cf6" maxOpacity={0.3} flickerChance={0.1} />
      <Meteors number={14} />
      <div className="absolute -right-24 -top-24 size-96 rounded-full bg-primary/20 blur-3xl" aria-hidden />
      <div className="absolute -bottom-32 -left-16 size-96 rounded-full bg-cyan-500/10 blur-3xl" aria-hidden />

      <div className="relative flex h-full flex-col justify-center px-14">
        <h2 className="max-w-md text-3xl font-semibold leading-tight tracking-tight">
          <TextAnimate animation="blurInUp" by="word" as="span" className="block">
            One long video in.
          </TextAnimate>
          <span className="text-brand-gradient">A week of shorts out.</span>
        </h2>

        <div className="relative mt-10 h-[23rem] max-w-md overflow-hidden [mask-image:linear-gradient(to_bottom,#000_70%,transparent)]">
          <AnimatedList delay={1400}>
            {EVENTS.map(({ icon: Icon, title, body }) => (
              <div key={title} className="flex w-full items-center gap-3 rounded-xl border border-border bg-background/80 p-3 shadow-sm backdrop-blur">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{title}</p>
                  <p className="truncate text-xs text-muted-foreground">{body}</p>
                </div>
                <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
              </div>
            ))}
          </AnimatedList>
        </div>
      </div>
    </aside>
  );
}
