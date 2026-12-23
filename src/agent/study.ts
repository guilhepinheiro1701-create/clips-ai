/**
 * Lumi's own study of this channel: what repeats in the videos that did
 * better or worse than usual, worked out from the numbers (no model), once a
 * day. The lessons go into every conversation.
 */
import 'server-only';
import { prisma } from '@/lib/db';
import type { Group, Pattern } from '@/lib/analytics';
import { videoPatterns } from '@/services/analytics';

const DAY = 86_400_000;
const WEEKDAYS: Record<string, string> = { Monday: 'segunda', Tuesday: 'terça', Wednesday: 'quarta', Thursday: 'quinta', Friday: 'sexta', Saturday: 'sábado', Sunday: 'domingo' };
const TRAITS: Array<[Pattern, (g: string) => string]> = [
  ['hour', (g) => `postados às ${g}`],
  ['weekday', (g) => `postados em dia de ${WEEKDAYS[g] ?? g}`],
  ['duration', (g) => `com duração de ${bandWord(g)}`],
  ['hashtag', (g) => `com a hashtag #${g}`],
  ['hook_length', (g) => `com gancho de ${bandWord(g)}`],
  ['moment_kind', (g) => `do tipo "${g}"`],
  ['project', (g) => `tirados de "${g.slice(0, 60)}"`],
];

/** "15 to 30s" and "13 words or more", as lib/analytics writes its bands, in Portuguese. */
export const bandWord = (g: string) =>
  WEEKDAYS[g] ?? g.replace(/^under (\d+)/, 'menos de $1').replace(' to ', ' a ').replace(/(\d+)( words|s)? or more/, '$1$2 ou mais').replace('words', 'palavras').replace(/(\d)s\b/, '$1 s');

export function lessonsFrom(groups: Group[], say: (group: string) => string): string[] {
  const solid = groups.filter((g) => !g.weak && g.against_usual !== null);
  const out: string[] = [];
  const line = (g: Group) => `Vídeos ${say(g.group)} fazem ${g.against_usual!.toLocaleString('pt-BR')}x o normal (${g.videos} vídeos).`;
  const best = solid[0];
  const worst = solid.at(-1);
  if (best && best.against_usual! >= 1.25) out.push(line(best));
  if (worst && worst !== best && worst.against_usual! <= 0.75) out.push(line(worst));
  return out;
}

export async function studyChannel(userId: string): Promise<string[]> {
  const lessons: string[] = [];
  for (const [by, say] of TRAITS) lessons.push(...lessonsFrom((await videoPatterns(userId, { by, metric: 'views', days: 90 })).groups, say));
  await prisma.$transaction([
    prisma.agentMemory.deleteMany({ where: { userId, kind: 'lesson' } }),
    prisma.agentMemory.createMany({ data: lessons.map((text) => ({ userId, kind: 'lesson', text })) }),
    prisma.appSetting.upsert({ where: { key: `lumiStudy:${userId}` }, create: { key: `lumiStudy:${userId}`, value: new Date().toISOString() }, update: { value: new Date().toISOString() } }),
  ]);
  return lessons;
}

export async function studiedAt(userId: string): Promise<string | null> {
  return (await prisma.appSetting.findUnique({ where: { key: `lumiStudy:${userId}` } }))?.value ?? null;
}

/** Study again when the last one is over a day old. Never in the way of an answer. */
export async function keepStudying(userId: string): Promise<void> {
  const at = await studiedAt(userId);
  if (!at || Date.now() - Date.parse(at) > DAY) await studyChannel(userId).catch((err) => console.warn('[lumi] study failed:', (err as Error).message));
}
