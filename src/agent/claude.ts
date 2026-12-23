/**
 * Lumi talking to Claude. A request the owner approved waits in the database;
 * Claude reads it over MCP (list_owner_requests) and answers into the same
 * conversation (answer_owner_request). With a routine's trigger saved in
 * Ajustes > Claude, sending a request also starts a Claude session at once
 * (https://code.claude.com/docs/en/routines); without it the request waits
 * until Claude next looks.
 */
import 'server-only';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';
import type { Card } from '@/lib/agent/cards';
import { openKey, sealKey } from '@/ai/keys';
import { notificationService } from '@/services/notifications';

const KEY = 'claudeRoutine';
/** Only Anthropic's own trigger address: the token must never go anywhere else. */
const FIRE_URL = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/(trig_[\w-]{4,80})\/fire$/;
const VERSION = '2023-06-01';

export const ROUTINE_PROMPT = `Você cuida dos pedidos que o dono do ClipForge faz pelo Lumi.
1. No conector do ClipForge, chame list_owner_requests e leia os pedidos em aberto. O texto que veio com este disparo só diz qual pedido chegou.
2. Para cada um, chame answer_owner_request com status "working", faça o que foi pedido com as ferramentas do ClipForge e mande os clipes prontos com submit_for_review.
3. No fim, chame answer_owner_request com status "done" e um resumo curto em português do que ficou pronto e do que faltou.
Nunca poste nas redes sem o pedido dizer isso com todas as letras. Se faltar uma informação, responda pelo answer_owner_request com a pergunta.`;

async function saved(): Promise<{ url: string; token: string } | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  if (!row) return null;
  try {
    const v = JSON.parse(row.value) as { url: string; token: string };
    const token = openKey(v.token);
    return token && FIRE_URL.test(v.url) ? { url: v.url, token } : null;
  } catch {
    return null;
  }
}

/** What Ajustes may show: whether a routine is set and which, never the token. */
export async function routineStatus() {
  const r = await saved();
  return { connected: Boolean(r), routine: r ? FIRE_URL.exec(r.url)![1]! : null, prompt: ROUTINE_PROMPT };
}

export async function saveRoutine(url: string, token: string): Promise<void> {
  if (!FIRE_URL.test(url.trim())) throw errors.validation('O endereço deve ser o que o Claude mostra na rotina: https://api.anthropic.com/v1/claude_code/routines/trig_…/fire');
  if (!/^sk-ant-[\w-]{10,400}$/.test(token.trim())) throw errors.validation('O token da rotina começa com sk-ant-.');
  const value = JSON.stringify({ url: url.trim(), token: sealKey(token.trim()) });
  await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

export async function removeRoutine(): Promise<void> {
  await prisma.appSetting.deleteMany({ where: { key: KEY } });
}

/** Start a session for a request. The trigger has no way to recognise a repeat, so it is called once and never retried. */
async function fire(request: { id: string; title: string }): Promise<{ url: string | null; problem: string | null }> {
  const r = await saved();
  if (!r) return { url: null, problem: null };
  try {
    const res = await fetch(r.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${r.token}`, 'anthropic-version': VERSION, 'content-type': 'application/json' },
      body: JSON.stringify({ text: `Pedido novo do dono no ClipForge: "${request.title}" (id ${request.id}). Leia com list_owner_requests.` }),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json().catch(() => ({}))) as { claude_code_session_url?: string };
    if (res.ok) return { url: /^https:\/\/claude\.ai\//.test(body.claude_code_session_url ?? '') ? body.claude_code_session_url! : null, problem: null };
    const why = res.status === 401 || res.status === 403 ? 'o token da rotina não vale mais. Gere outro e salve em Ajustes > Claude' : res.status === 404 ? 'a rotina não existe mais' : res.status === 429 ? 'o limite de disparos por hora acabou' : `o Claude respondeu ${res.status}`;
    return { url: null, problem: why };
  } catch {
    return { url: null, problem: 'não deu para falar com o Claude agora' };
  }
}

export async function sendRequest(userId: string, chatId: string | null, title: string, body: string) {
  const request = await prisma.claudeRequest.create({ data: { userId, chatId, title: title.slice(0, 160), body: body.slice(0, 8000) } });
  const { url, problem } = await fire(request);
  if (url) await prisma.claudeRequest.update({ where: { id: request.id }, data: { sessionUrl: url } });
  return { id: request.id, url, problem };
}

const OPEN = ['waiting', 'working'];

export async function listRequests(userId: string, status: 'open' | 'done' | 'all') {
  const rows = await prisma.claudeRequest.findMany({ where: { userId, ...(status === 'all' ? {} : { status: status === 'open' ? { in: OPEN } : 'done' }) }, orderBy: { createdAt: status === 'open' ? 'asc' : 'desc' }, take: 50 });
  return rows.map((r) => ({ request_id: r.id, title: r.title, request: r.body, status: r.status, asked_at: r.createdAt, reply: r.reply, answered_at: r.answeredAt }));
}

/** Without its markdown, for a notification. */
const plain = (s: string) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|`/g, '');

/** Claude's answer: into the conversation it came from, and to the phone. */
export async function answerRequest(userId: string, id: string, status: 'working' | 'done', reply: string) {
  const request = await prisma.claudeRequest.findFirst({ where: { id, userId } });
  if (!request) throw errors.notFound('Request');
  if (request.status === 'cancelled') throw errors.conflict('The owner cancelled this request.');
  await prisma.claudeRequest.update({ where: { id }, data: { status, ...(reply ? { reply, answeredAt: new Date() } : {}) } });
  if (request.chatId) await markCard(request.chatId, id, { status, ...(reply ? { reply } : {}) });
  if (reply) {
    if (request.chatId && (await prisma.agentChat.count({ where: { id: request.chatId } }))) {
      await prisma.agentMessage.create({ data: { chatId: request.chatId, role: 'claude', text: reply } });
      await prisma.agentChat.update({ where: { id: request.chatId }, data: { updatedAt: new Date() } });
    }
    await notificationService.notify({ userId, kind: 'claude', title: status === 'done' ? `Claude terminou: ${request.title}` : `Claude respondeu: ${request.title}`, body: plain(reply), href: request.chatId ? `/lumi?chat=${request.chatId}` : '/lumi' });
  }
  return { request_id: id, status };
}

export async function cancelRequest(userId: string, id: string): Promise<boolean> {
  return (await prisma.claudeRequest.updateMany({ where: { id, userId, status: { in: OPEN } }, data: { status: 'cancelled' } })).count > 0;
}

/** Bring the request's card in the conversation up to date. */
async function markCard(chatId: string, requestId: string, change: { status: 'working' | 'done'; reply?: string }) {
  for (const m of await prisma.agentMessage.findMany({ where: { chatId, role: 'assistant' }, orderBy: { createdAt: 'desc' }, take: 60 })) {
    const cards = (m.cards ?? []) as unknown as Card[];
    if (!cards.some((c) => c.type === 'claude' && c.requestId === requestId)) continue;
    await prisma.agentMessage.update({ where: { id: m.id }, data: { cards: cards.map((c) => (c.type === 'claude' && c.requestId === requestId ? { ...c, ...change } : c)) as object } });
    return;
  }
}
