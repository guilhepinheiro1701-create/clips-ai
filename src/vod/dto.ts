/**
 * What the browser gets to know about a project's stream: enough to draw the
 * timeline and say where each clip sits in the broadcast. Chat itself, the
 * storage key it lives under, and the raw signals stay on the server.
 */
import type { VodState } from './types';

export function toStreamDto(state: VodState) {
  const downloaded = new Set(state.sections.flatMap((s) => s.momentIds));
  return {
    platform: state.info.platform,
    url: state.info.url,
    title: state.info.title,
    channel: state.info.channel,
    durationSec: state.info.durationSec,
    mode: state.mode,
    chapters: state.info.chapters,
    /** Long mode: what the streamer was doing, in order (vod/activities.ts). */
    activities: state.activities ?? [],
    chat: state.chat
      ? { available: state.chat.available, messages: state.chat.messages, method: state.chat.method, reason: state.chat.reason }
      : null,
    lagSec: state.lagSec,
    lagMeasured: state.lagMeasured,
    chart: state.chart,
    moments: state.moments.map((m) => ({
      id: m.id,
      peak: m.peak,
      start: m.start,
      end: m.end,
      strength: m.strength,
      dominant: m.signals.dominant,
      chapter: m.chapter,
      label: m.label ?? null,
      downloaded: downloaded.has(m.id),
      /** Added by the user from the timeline, not found by the algorithm. */
      userAdded: m.id.startsWith('u'),
      /** Why it was picked, in plain terms, strongest first. */
      reasons: momentReasons(m),
      chatSample: m.chatSample.slice(0, 3),
    })),
    viewerClips: state.viewerClips?.length ?? null,
    sections: state.sections,
  };
}

export type StreamDto = ReturnType<typeof toStreamDto>;

const KIND: Record<string, string> = {
  laugh: 'chat laughing',
  hype: 'chat hyped',
  shock: 'chat shocked',
  fail: 'a fail',
  cringe: 'a cringe moment',
  wholesome: 'a wholesome moment',
  rage: 'the streamer raging',
};

/** The signals behind a moment, as short phrases, strongest first. */
export function momentReasons(m: VodState['moments'][number]): string[] {
  const s = m.signals;
  const out: Array<[number, string]> = [];
  if (s.viewerClips) out.push([10, `clipped by ${s.viewerClips} viewer${s.viewerClips === 1 ? '' : 's'}`]);
  if (s.chatZ >= 2) out.push([s.chatZ, s.chatZ >= 5 ? 'chat exploded' : 'chat picked up']);
  if (s.dominant) out.push([s.reactionZ, KIND[s.dominant] ?? s.dominant]);
  if (s.clipRequests) out.push([3 + s.clipRequests, `${s.clipRequests} "clip it"`]);
  if (s.consensus >= 0.4) out.push([s.consensus * 6, 'chat in unison']);
  if ((s.excitedShare ?? 0) >= 0.25) out.push([3, 'chat shouting']);
  if (Math.max(s.audioZ, s.onsetZ ?? 0) >= 2) out.push([Math.max(s.audioZ, s.onsetZ ?? 0), 'streamer got loud']);
  if ((s.motionZ ?? 0) >= 2.5) out.push([s.motionZ ?? 0, 'action on screen']);
  if ((s.camZ ?? 0) >= 2.5) out.push([s.camZ ?? 0, 'reacting on cam']);
  if ((s.sustainSec ?? 0) >= 20) out.push([2.5, `chat kept going for ${Math.round(s.sustainSec ?? 0)}s`]);
  if ((s.watchInterest ?? 0) >= 0.6) out.push([(s.watchInterest ?? 0) * 8, s.watchTag ? `AI saw: ${s.watchTag}` : 'AI flagged it']);
  if ((s.burstZ ?? 0) >= 2) out.push([s.burstZ ?? 0, 'laughing / cheering']);
  if ((s.brightZ ?? 0) >= 2) out.push([s.brightZ ?? 0, 'screaming']);
  if ((s.noiseShare ?? 0) >= 0.3) out.push([0, 'lots of alerts in chat']);
  return out.sort((a, b) => b[0] - a[0]).map(([, text]) => text).slice(0, 4);
}
