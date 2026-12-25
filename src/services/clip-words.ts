/**
 * What is said in a clip, kept true when its edges move. The transcript and
 * the hook used to stay as they were cut first, so a clip re-cut elsewhere in
 * the video kept the opening line of another moment, and everything that
 * learns from words (the analytics, the examples shown to the AI) was misled.
 */
import 'server-only';
import { wordsBetween } from '@/ai/edges';
import { generateHook } from '@/ai/metadata';
import { prisma } from '@/lib/db';
import type { TranscriptWord } from '@/types';
import { transcriptionService } from './transcription';

export function spoken(words: TranscriptWord[]): { transcript: string; hook: string } {
  const transcript = words.map((w) => w.w.trim()).join(' ').slice(0, 20_000);
  return { transcript, hook: transcript ? generateHook(transcript) : '' };
}

/** The words between two seconds of a video, or null when it has no word timings there. */
export async function wordsOfRange(videoId: string | undefined, start: number, end: number) {
  if (!videoId) return null;
  const words = wordsBetween(await transcriptionService.load(videoId), start, end);
  return words.length ? spoken(words) : null;
}

const DONE = 'clip-words:refreshed';

/** Once per server: the clips cut before this was kept true. */
export async function refreshAllWords(): Promise<number> {
  if (await prisma.appSetting.findUnique({ where: { key: DONE } })) return 0;
  const videos = await prisma.video.findMany({ where: { transcript: { isNot: null } }, select: { id: true, projectId: true } });
  let fixed = 0;
  for (const video of videos) {
    const segments = await transcriptionService.load(video.id);
    const clips = await prisma.clip.findMany({ where: { projectId: video.projectId }, select: { id: true, start: true, end: true, hook: true, transcript: true } });
    for (const clip of clips) {
      const words = wordsBetween(segments, clip.start, clip.end);
      if (!words.length) continue;
      const now = spoken(words);
      // A title writer's hook on an unmoved clip is not a quote: leave it.
      if (now.transcript.slice(0, 60) === clip.transcript.slice(0, 60) && clip.hook) continue;
      // Only an automatic hook is replaced: one quoted from the old words, or shared with a sibling clip.
      const automatic = !clip.hook || clip.hook === generateHook(clip.transcript) || clips.some((c) => c.id !== clip.id && c.hook === clip.hook);
      await prisma.clip.update({ where: { id: clip.id }, data: automatic ? now : { transcript: now.transcript } });
      fixed++;
    }
  }
  await prisma.appSetting.create({ data: { key: DONE, value: String(fixed) } });
  return fixed;
}
