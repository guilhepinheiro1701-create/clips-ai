'use client';

/**
 * What the product does, one card per capability, each with a small moving
 * illustration of that capability rather than a stock icon.
 */
import { motion } from 'motion/react';
import { AudioLines, Captions, Crop, Gamepad2, Link2, Scissors, Sparkles } from 'lucide-react';
import { BentoCard, BentoGrid } from '@/components/magicui/bento-grid';
import { AnimatedList } from '@/components/magicui/animated-list';
import { Marquee } from '@/components/magicui/marquee';
import { cn } from '@/lib/utils';
import type { LucideIcon } from 'lucide-react';

/**
 * Bento cards paint their icon neutral-700, which all but vanishes on a dark
 * card. Wrapping the icon lets the brand colour win without editing the
 * vendored component — tailwind-merge keeps the later colour class.
 */
function tinted(Icon: LucideIcon) {
  const Tinted = ({ className }: { className?: string }) => <Icon className={cn(className, 'text-primary')} />;
  Tinted.displayName = `Tinted(${Icon.displayName ?? 'Icon'})`;
  return Tinted;
}

/** Labels are the scorer's own highlight names; the numbers are illustrative. */
const MOMENTS = [
  { score: 94, label: 'Strong hook', time: '12:04' },
  { score: 91, label: 'Clear payoff', time: '31:40' },
  { score: 88, label: 'Intense action moment', time: '47:12' },
  { score: 86, label: 'Personal story', time: '05:55' },
  { score: 83, label: 'Counter-intuitive moment', time: '22:18' },
];

function Moments() {
  return (
    <div className="absolute inset-x-0 top-4 h-[40%] overflow-hidden px-6 [mask-image:linear-gradient(to_top,transparent_5%,#000_45%)]">
      <AnimatedList delay={1800}>
        {MOMENTS.map((m) => (
          <div key={m.time} className="flex w-full items-center gap-3 rounded-xl border border-border bg-card/80 p-3 shadow-sm backdrop-blur">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-brand-gradient text-sm font-bold text-white">
              {m.score}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{m.label}</p>
              <p className="text-xs text-muted-foreground">at {m.time}</p>
            </div>
          </div>
        ))}
      </AnimatedList>
    </div>
  );
}

function Reframe() {
  return (
    <div className="absolute inset-x-6 top-6 flex h-[48%] items-center justify-center">
      <div className="relative aspect-video h-full overflow-hidden rounded-lg border border-border bg-gradient-to-br from-muted to-muted/40">
        {/* The subject moves; the 9:16 window follows it. */}
        <motion.div
          className="absolute top-1/3 size-8 rounded-full bg-primary/70 blur-[1px]"
          animate={{ left: ['15%', '70%', '40%', '15%'] }}
          transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.div
          className="absolute inset-y-1 w-[32%] rounded-md border-2 border-primary shadow-[0_0_0_999px_rgba(0,0,0,0.35)]"
          animate={{ left: ['5%', '58%', '30%', '5%'] }}
          transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut', delay: 0.25 }}
        />
      </div>
    </div>
  );
}

const WORDS = ['This', 'is', 'the', 'part', 'nobody', 'tells', 'you'];

function Karaoke() {
  return (
    <div className="absolute inset-x-6 top-10 flex h-[40%] items-center justify-center">
      <p className="text-center text-2xl font-extrabold uppercase leading-tight tracking-tight [text-shadow:0_2px_12px_rgb(0_0_0/0.25)]">
        {WORDS.map((w, i) => (
          <motion.span
            key={w}
            className="mx-1 inline-block"
            animate={{ color: ['hsl(var(--foreground))', 'hsl(var(--muted-foreground))', 'hsl(var(--foreground))'], scale: [1, 1.12, 1] }}
            transition={{ duration: 0.5, delay: i * 0.45, repeat: Infinity, repeatDelay: WORDS.length * 0.45 - 0.5 }}
          >
            {w}
          </motion.span>
        ))}
      </p>
    </div>
  );
}

function Facecam() {
  return (
    <div className="absolute inset-x-0 top-5 flex h-[52%] items-center justify-center">
      <div className="flex h-full aspect-[9/16] flex-col overflow-hidden rounded-xl border-2 border-border bg-background p-1">
        <div className="relative grid h-[36%] place-items-center rounded-t-lg bg-gradient-to-br from-foreground/25 to-foreground/5">
          <div className="size-7 rounded-full bg-white/70" />
        </div>
        <div className="relative mt-1 flex-1 overflow-hidden rounded-b-lg bg-gradient-to-br from-foreground/15 via-foreground/5 to-foreground/20">
          <motion.div
            className="absolute size-3 rounded-full bg-white/80"
            animate={{ left: ['20%', '70%', '45%', '20%'], top: ['30%', '55%', '70%', '30%'] }}
            transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}
          />
        </div>
      </div>
    </div>
  );
}

function Loudness() {
  return (
    <div className="absolute inset-x-6 top-8 flex h-[42%] items-end justify-center gap-1">
      {Array.from({ length: 28 }, (_, i) => (
        <motion.span
          key={i}
          className="w-1.5 rounded-full bg-gradient-to-t from-foreground to-foreground/40"
          animate={{ height: [`${20 + ((i * 37) % 60)}%`, '58%', `${15 + ((i * 53) % 70)}%`] }}
          transition={{ duration: 1.6, repeat: Infinity, repeatType: 'mirror', delay: i * 0.04, ease: 'easeInOut' }}
        />
      ))}
      <span className="absolute inset-x-0 top-[42%] border-t border-dashed border-foreground/40" />
      <span className="absolute right-0 top-[42%] -translate-y-full text-[10px] font-medium text-muted-foreground">−14 LUFS</span>
    </div>
  );
}

function JumpCuts() {
  const segments = [18, 6, 22, 5, 16, 7, 26];
  return (
    <div className="absolute inset-x-6 top-12 flex h-[30%] flex-col justify-center gap-3">
      <div className="flex h-8 overflow-hidden rounded-md border border-border">
        {segments.map((w, i) => (
          <motion.div
            key={i}
            className={cn(
              'h-full',
              i % 2 ? 'bg-[repeating-linear-gradient(135deg,hsl(var(--destructive)/0.5)_0_3px,transparent_3px_7px)]' : 'bg-primary/40',
            )}
            animate={{ width: i % 2 ? [`${w}%`, '0%', '0%', `${w}%`] : [`${w}%`, `${w * 1.3}%`, `${w * 1.3}%`, `${w}%`] }}
            transition={{ duration: 5, repeat: Infinity, times: [0, 0.35, 0.75, 1], ease: 'easeInOut' }}
          />
        ))}
      </div>
      <p className="text-center text-[11px] text-muted-foreground">Quiet gaps between words, gone.</p>
    </div>
  );
}

const SOURCES = ['MP4', 'MOV', 'MKV', 'WebM', 'YouTube', 'Vimeo', 'Twitch', 'TikTok', 'Instagram', 'Dailymotion', 'Facebook'];

function Sources() {
  return (
    <div className="absolute inset-x-0 top-10 [mask-image:linear-gradient(to_right,transparent,#000_15%,#000_85%,transparent)]">
      <Marquee pauseOnHover className="[--duration:28s]">
        {SOURCES.map((s) => (
          <span key={s} className="rounded-full border border-border bg-card px-4 py-2 text-sm font-medium shadow-sm">
            {s}
          </span>
        ))}
      </Marquee>
      <Marquee reverse pauseOnHover className="[--duration:34s]">
        {['9:16 vertical', '1:1 square', '16:9 wide', 'Burned-in captions', 'MP4 · H.264', 'Thumbnails'].map((s) => (
          <span key={s} className="rounded-full border border-primary/20 bg-primary/5 px-4 py-2 text-sm font-medium text-primary">
            {s}
          </span>
        ))}
      </Marquee>
    </div>
  );
}

const FEATURES = [
  {
    Icon: tinted(Sparkles),
    name: 'Finds the moments',
    description: 'Every stretch of the video is scored on eighteen signals — hook, payoff, a quotable line, a strong opinion, the back-and-forth, the cuts and the loudness of the action — then the best non-overlapping ones are kept.',
    className: 'col-span-3 lg:col-span-2',
    background: <Moments />,
  },
  {
    Icon: tinted(Crop),
    name: 'Reframes vertically',
    description: 'Real face detection steers the crop, so it follows whoever is speaking.',
    className: 'col-span-3 lg:col-span-1',
    background: <Reframe />,
  },
  {
    Icon: tinted(Captions),
    name: 'Captions that pop',
    description: 'Word-level timing drives karaoke highlights in seven editable styles.',
    className: 'col-span-3 md:col-span-1',
    background: <Karaoke />,
  },
  {
    Icon: tinted(Gamepad2),
    name: 'Facecam split for streams',
    description: 'The webcam is found and given its own panel above the game.',
    className: 'col-span-3 md:col-span-1',
    background: <Facecam />,
  },
  {
    Icon: tinted(AudioLines),
    name: 'Clean, level audio',
    description: 'Measured loudness normalisation, voice enhancement and noise reduction.',
    className: 'col-span-3 md:col-span-1',
    background: <Loudness />,
  },
  {
    Icon: tinted(Scissors),
    name: 'Jump cuts',
    description: 'Dead air between sentences is cut — a laugh or a sound in a gap is kept.',
    className: 'col-span-3 lg:col-span-1',
    background: <JumpCuts />,
  },
  {
    Icon: tinted(Link2),
    name: 'Bring it from anywhere',
    description: 'Upload a file or paste a link from the platforms you already use.',
    className: 'col-span-3 lg:col-span-2',
    background: <Sources />,
  },
];

export function FeatureBento() {
  return (
    // The card's description is neutral-400 on white — under 3:1. The
    // descendant selector outranks that single class.
    <BentoGrid className="auto-rows-[20rem] grid-cols-3 [&_h3+p]:text-muted-foreground [&_h3]:text-foreground">
      {FEATURES.map((f) => (
        <BentoCard key={f.name} {...f} href="/signup" cta="Try it free" />
      ))}
    </BentoGrid>
  );
}
