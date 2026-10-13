/**
 * Small platform marks for Twitch and Kick, in their own colours. Lucide has
 * Twitch's glyph; Kick has none, so its mark is the letter on its green.
 */
import { Twitch } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { VodPlatform } from '@/vod/url';

export function PlatformMark({ platform, className }: { platform: VodPlatform; className?: string }) {
  if (platform === 'twitch') {
    return (
      <span className={cn('grid size-5 shrink-0 place-items-center rounded bg-[#9146FF] text-white', className)} aria-label="Twitch">
        <Twitch className="size-3" />
      </span>
    );
  }
  return (
    <span
      className={cn('grid size-5 shrink-0 place-items-center rounded bg-[#53FC18] text-[11px] font-black leading-none text-black', className)}
      aria-label="Kick"
    >
      K
    </span>
  );
}
