/**
 * The two clocks of a VOD project: seconds in the joined source the editor
 * plays, and seconds of the original broadcast. Pure, so the browser can use
 * it to show "at 2:13:45 in the stream" next to a clip.
 */
import type { VodSection } from './types';

// ---------------------------------------------------------------------------

export function sectionAt(sections: VodSection[], t: number): VodSection | null {
  return sections.find((s) => t >= s.start - 0.001 && t <= s.end + 0.001) ?? null;
}

/** Stitched-file seconds → broadcast seconds. */
export function toVodTime(sections: VodSection[], t: number): number | null {
  const s = sectionAt(sections, t);
  return s ? round(s.vodStart + (t - s.start)) : null;
}

/** Broadcast seconds → stitched-file seconds, when that moment was downloaded. */
export function fromVodTime(sections: VodSection[], vodT: number): number | null {
  for (const s of sections) {
    const local = vodT - s.vodStart;
    if (local >= 0 && local <= s.end - s.start) return round(s.start + local);
  }
  return null;
}

/** Clamp a clip to the section it starts in, so it never spans a seam. */
export function clampToSection(sections: VodSection[], start: number, end: number): { start: number; end: number } {
  const s = sectionAt(sections, start) ?? sectionAt(sections, end);
  if (!s) return { start, end };
  return { start: Math.max(s.start, start), end: Math.min(s.end, end) };
}

export const round = (v: number) => Math.round(v * 1000) / 1000;

/** h:mm:ss, the way stream timestamps are written. */
export function formatStreamTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * A link to the VOD at a time. Twitch takes ?t=1h2m3s; Kick's player has no
 * documented start parameter, so its link opens the VOD and the time is shown
 * beside it.
 */
export function streamLinkAt(platform: 'twitch' | 'kick', url: string, sec: number): string {
  if (platform !== 'twitch') return url;
  const total = Math.max(0, Math.floor(sec));
  const t = `${Math.floor(total / 3600)}h${Math.floor((total % 3600) / 60)}m${total % 60}s`;
  return `${url}${url.includes('?') ? '&' : '?'}t=${t}`;
}
