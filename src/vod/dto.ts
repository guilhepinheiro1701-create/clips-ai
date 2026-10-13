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
    })),
    sections: state.sections,
  };
}

export type StreamDto = ReturnType<typeof toStreamDto>;
