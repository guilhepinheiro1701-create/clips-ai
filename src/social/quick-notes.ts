/**
 * Quick responses for fix requests: the owner's own ready-made notes, each a
 * short balloon title and the full note it sends. The phone app shows them as
 * balloons when asking for fixes; one tap adds the note and sends the clip
 * back to Claude. Kept per user in AppSetting.
 */
import "server-only";
import { prisma } from "@/lib/db";

export interface QuickNote {
  id: string;
  title: string;
  text: string;
}

export const QUICK_NOTES_MAX = 40;
const key = (userId: string) => `review:quickNotes:${userId}`;

export async function quickNotes(userId: string): Promise<QuickNote[]> {
  const raw = (await prisma.appSetting.findUnique({ where: { key: key(userId) } }))?.value;
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    return Array.isArray(list) ? cleanQuickNotes(list as QuickNote[]) : [];
  } catch {
    return [];
  }
}

/** Trimmed, without blanks or repeated ids, at most QUICK_NOTES_MAX, in the owner's order. */
export function cleanQuickNotes(list: Array<Partial<QuickNote>>): QuickNote[] {
  const seen = new Set<string>();
  const out: QuickNote[] = [];
  for (const n of list) {
    const title = (n.title ?? "").trim().slice(0, 40);
    const text = (n.text ?? "").trim().slice(0, 2000);
    if (!title || !text) continue;
    let id = (n.id ?? "").trim().slice(0, 40) || Math.random().toString(36).slice(2, 10);
    while (seen.has(id)) id = Math.random().toString(36).slice(2, 10);
    seen.add(id);
    out.push({ id, title, text });
    if (out.length >= QUICK_NOTES_MAX) break;
  }
  return out;
}

export async function setQuickNotes(userId: string, list: Array<Partial<QuickNote>>): Promise<QuickNote[]> {
  const clean = cleanQuickNotes(list);
  const value = JSON.stringify(clean);
  await prisma.appSetting.upsert({ where: { key: key(userId) }, create: { key: key(userId), value }, update: { value } });
  return clean;
}
