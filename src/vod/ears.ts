/**
 * The clipper's ears: what every other thermometer read around a moment, in
 * words, for the AI that watches the stream frame by frame. A frame is
 * silent; a clipper never is.
 */
import { hypeCurve } from './moments';
import type { VodChapter, VodTimeline } from './types';

const peak = (series: number[] | null, i: number, r: number) => {
  if (!series) return null;
  let best = -Infinity;
  for (let j = Math.max(0, i - r); j <= Math.min(series.length - 1, i + r); j++) best = Math.max(best, series[j]);
  return Number.isFinite(best) ? best : null;
};

export function earsFor(timeline: VodTimeline, lagSec: number, chapters: VodChapter[]): (t: number) => string {
  const curve = hypeCurve(timeline, lagSec, chapters);
  const r = Math.max(1, Math.round(5 / timeline.binSec));
  return (t: number) => {
    const i = Math.round(t / timeline.binSec);
    const parts: string[] = [];
    const audio = peak(curve.audioZ, i, r);
    const onset = peak(curve.onsetZ, i, r);
    const bright = peak(curve.brightZ, i, r);
    const bursts = peak(curve.burstZ, i, r);
    const loud = Math.max(audio ?? -9, onset ?? -9);
    if (loud >= 2) parts.push(`streamer loud (+${loud.toFixed(1)}σ)`);
    else if (audio !== null && audio <= -1.5) parts.push('quiet');
    if (loud >= 0.5 && (bright ?? 0) >= 2) parts.push('screaming / high-pitched');
    if (loud >= 0.5 && (bursts ?? 0) >= 2) parts.push('laughing or cheering bursts');
    const chat = peak(curve.chatZ, i, r);
    const react = peak(curve.reactZ, i, r);
    if ((chat ?? 0) >= 2 || (react ?? 0) >= 2) parts.push(`chat busy (+${Math.max(chat ?? 0, react ?? 0).toFixed(1)}σ)`);
    if ((peak(curve.clipRequests, i, r) ?? 0) > 0) parts.push('viewers asking to clip');
    if ((peak(curve.viewerClips, i, r) ?? 0) > 0) parts.push('viewers clipped this');
    return parts.length ? parts.join(', ') : 'nothing unusual heard';
  };
}
