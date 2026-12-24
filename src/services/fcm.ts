/**
 * Google's push (Firebase Cloud Messaging) to the ClipForge phone app: news
 * arrives at once with the app closed, with no permanent notification.
 *
 * The owner makes a free Firebase project and gives two files in Settings:
 * google-services.json (how the app finds the project; the app reads it from
 * here, so nothing is built into the APK) and a service account key (how this
 * server sends). The key is sealed and never leaves the server.
 *
 * Google carries the messages but cannot read them: each phone makes a random
 * key, tells it to this server only, and the news travels as AES-256-GCM.
 */
import 'server-only';
import { createCipheriv, createHash, createSign, randomBytes } from 'node:crypto';
import type { Notification } from '@prisma/client';
import { openKey, sealKey } from '@/ai/keys';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';

/** The package the phone's build has (android/app/build.gradle.kts). */
export const APP_PACKAGE = 'app.clipforge.android.debug';

export interface AppSide { projectId: string; senderId: string; appId: string; apiKey: string }
export interface ServerSide { projectId: string; clientEmail: string; privateKey: string }
interface Saved { app?: AppSide; server?: ServerSide }

export interface Device {
  token: string;
  /** 32 random bytes the phone made, base64. */
  key: string;
  name: string;
  /** Kinds of news the owner wants on this phone. */
  kinds: string[];
  /** One message per clip, once every network answered. */
  waitAll: boolean;
  at: string;
}

const CONFIG = 'fcm:config';
const DEVICES = 'fcm:device:';
const deviceKey = (userId: string, token: string) => `${DEVICES}${userId}:${createHash('sha256').update(token).digest('hex').slice(0, 32)}`;

const seal = (v: unknown) => sealKey(JSON.stringify(v));
function unseal<T>(raw: string | undefined): T | null {
  const plain = raw ? openKey(raw) : null;
  return plain ? (JSON.parse(plain) as T) : null;
}

// --- The two files -------------------------------------------------------------

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const PROJECT = /^[a-z0-9-]{4,40}$/;

/** Which of the two files this is, and what we need of it. */
export function readFile(text: string): Saved {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw errors.validation('That file is not from Firebase. Send google-services.json and the service account key.');
  }
  if (j?.type === 'service_account') {
    const server = { projectId: str(j.project_id), clientEmail: str(j.client_email), privateKey: str(j.private_key) };
    if (!PROJECT.test(server.projectId) || !server.clientEmail || !server.privateKey.includes('PRIVATE KEY')) throw errors.validation('That service account key is incomplete. Create a new one in Firebase.');
    return { server };
  }
  const info = j?.project_info as Record<string, unknown> | undefined;
  const clients = j?.client as Array<{ client_info?: { mobilesdk_app_id?: string; android_client_info?: { package_name?: string } }; api_key?: Array<{ current_key?: string }> }> | undefined;
  if (!info || !Array.isArray(clients)) throw errors.validation('That file is not from Firebase. Send google-services.json and the service account key.');
  const mine = clients.find((c) => c.client_info?.android_client_info?.package_name === APP_PACKAGE);
  if (!mine) throw errors.validation(`Register the Android app in Firebase with the package name ${APP_PACKAGE} and download google-services.json again.`);
  const app = { projectId: str(info.project_id), senderId: str(info.project_number), appId: str(mine.client_info?.mobilesdk_app_id), apiKey: str(mine.api_key?.[0]?.current_key) };
  if (!PROJECT.test(app.projectId) || !app.senderId || !app.appId || !app.apiKey) throw errors.validation('That google-services.json is incomplete. Download it again.');
  return { app };
}

const load = async () => unseal<Saved>((await prisma.appSetting.findUnique({ where: { key: CONFIG } }))?.value) ?? {};

export async function saveFiles(texts: string[]): Promise<void> {
  const given = texts.map(readFile).reduce((a, b) => ({ ...a, ...b }), {});
  const next: Saved = { ...(await load()), ...given };
  if (next.app && next.server && next.app.projectId !== next.server.projectId) {
    // Both new: a mix-up. One new: the owner is moving to another project, so the old half goes.
    if (given.app && given.server) throw errors.validation('The two files are from different Firebase projects.');
    if (given.app) delete next.server;
    else delete next.app;
  }
  token = null;
  const value = seal(next);
  await prisma.appSetting.upsert({ where: { key: CONFIG }, create: { key: CONFIG, value }, update: { value } });
}

export async function removeFcm(): Promise<void> {
  token = null;
  await prisma.appSetting.deleteMany({ where: { OR: [{ key: CONFIG }, { key: { startsWith: DEVICES } }] } });
}

/** What the phone needs to find the project, once both halves are here. */
export async function appSide(): Promise<AppSide | null> {
  const c = await load();
  return c.app && c.server ? c.app : null;
}

// --- Phones ----------------------------------------------------------------------

async function devicesOf(userId: string): Promise<Array<Device & { id: string }>> {
  const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: `${DEVICES}${userId}:` } } });
  return rows.flatMap((r) => {
    const d = unseal<Device>(r.value);
    return d ? [{ ...d, id: r.key }] : [];
  });
}

export async function saveDevice(userId: string, d: Omit<Device, 'at'>): Promise<void> {
  const key = deviceKey(userId, d.token);
  const value = seal({ ...d, at: new Date().toISOString() } satisfies Device);
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
  // The same phone after a reinstall or a new token: its key is the same only until then, its name stays.
  for (const old of await devicesOf(userId)) if (old.id !== key && old.key === d.key) await prisma.appSetting.deleteMany({ where: { key: old.id } });
}

export async function dropDevice(userId: string, deviceToken: string): Promise<void> {
  await prisma.appSetting.deleteMany({ where: { key: deviceKey(userId, deviceToken) } });
}

export async function fcmState(userId: string) {
  const c = await load();
  return {
    package: APP_PACKAGE,
    project: c.app?.projectId ?? c.server?.projectId ?? null,
    hasApp: Boolean(c.app),
    hasKey: Boolean(c.server),
    devices: (await devicesOf(userId)).map((d) => ({ name: d.name, at: d.at })),
  };
}

// --- Sending ----------------------------------------------------------------------

let token: { value: string; until: number } | null = null;

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url');

/** A Google access token for the service account (one hour). */
async function accessToken(s: ServerSide): Promise<string> {
  if (token && token.until > Date.now()) return token.value;
  const now = Math.floor(Date.now() / 1000);
  // Always Google's own address, whatever the file says.
  const aud = 'https://oauth2.googleapis.com/token';
  const body = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ iss: s.clientEmail, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud, iat: now, exp: now + 3600 }))}`;
  const assertion = `${body}.${createSign('RSA-SHA256').update(body).sign(s.privateKey, 'base64url')}`;
  const res = await fetch(aud, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }), signal: AbortSignal.timeout(10_000) });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!res.ok || !data.access_token) throw new Error(`Google refused the service account key: ${data.error_description ?? data.error ?? res.status}`);
  token = { value: data.access_token, until: Date.now() + ((data.expires_in ?? 3600) - 120) * 1000 };
  return token.value;
}

/** AES-256-GCM the way Java reads it: iv, then the text with its tag at the end. */
export function encryptFor(key: string, plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64'), iv);
  return Buffer.concat([iv, c.update(plain, 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
}

type News = Pick<Notification, 'id' | 'kind' | 'title' | 'body' | 'href' | 'level' | 'data' | 'createdAt'>;
/** Google takes 4096 bytes of data; base64 adds a third. */
const MAX_BYTES = 2800;

/** The news as the phone reads it, cut down until it fits. */
export function pack(news: News[]): string {
  const cut = (body: number, list = news) => JSON.stringify({ items: list.map(({ id, kind, title, body: b, href, level, data, createdAt }) => ({ id, kind, title: title.slice(0, 120), body: b.slice(0, body), href, level, data, createdAt })) });
  for (const n of [600, 300, 120, 40]) if (Buffer.byteLength(cut(n)) <= MAX_BYTES) return cut(n);
  return news.length > 1 ? pack(news.slice(-(news.length - 1))) : cut(0);
}

async function send(s: ServerSide, d: Device & { id: string }, plain: string): Promise<void> {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${s.projectId}/messages:send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await accessToken(s)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ message: { token: d.token, data: { v: '1', c: encryptFor(d.key, plain) }, android: { priority: 'HIGH', ttl: '86400s' } } }),
    signal: AbortSignal.timeout(10_000),
  });
  if (res.ok) return;
  const e = ((await res.json().catch(() => ({}))) as { error?: { message?: string; details?: Array<{ errorCode?: string }> } }).error;
  const code = e?.details?.find((x) => x.errorCode)?.errorCode;
  if (res.status === 401) token = null;
  // Uninstalled, or signed up under another project: it signs up again by itself when the app opens.
  if (code === 'UNREGISTERED' || code === 'SENDER_ID_MISMATCH') await prisma.appSetting.deleteMany({ where: { key: d.id } });
  throw new Error(`Google did not take the message: ${e?.message ?? res.status}`);
}

const POSTS = ['published', 'draft', 'failed'];
const about = (n: Pick<Notification, 'data'>) => (n.data ?? {}) as { clipId?: string | null; platform?: string; waiting?: string[] };

/**
 * What to send a phone that wants one message per clip: nothing while other
 * networks are still answering, then everything about the clip together.
 * Silent messages make Android slow down the ones after them.
 */
export function bundle(n: News, recent: News[]): News[] {
  const { clipId, waiting = [] } = about(n);
  if (!clipId || !POSTS.includes(n.kind ?? '')) return [n];
  const same = [...recent.filter((r) => r.id !== n.id && about(r).clipId === clipId), n].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const answered = new Set(same.map((r) => about(r).platform));
  return waiting.some((p) => !answered.has(p)) ? [] : same;
}

/** Send a new notification to the owner's phones. Never throws. */
export async function pushNews(n: Notification): Promise<void> {
  try {
    if (!n.kind) return;
    const c = await load();
    if (!c.app || !c.server) return;
    const devices = await devicesOf(n.userId);
    if (!devices.length) return;
    const recent = POSTS.includes(n.kind) ? await prisma.notification.findMany({ where: { userId: n.userId, kind: { in: POSTS }, createdAt: { gte: new Date(Date.now() - 30 * 60_000) } } }) : [];
    for (const d of devices) {
      const items = (d.waitAll ? bundle(n, recent) : [n]).filter((x) => d.kinds.includes(x.kind ?? ''));
      if (items.length) await send(c.server, d, pack(items)).catch((err: Error) => console.warn('[fcm] not sent:', err.message));
    }
  } catch (err) {
    console.warn('[fcm] not sent:', (err as Error).message);
  }
}

/** A test message to every phone; throws with the reason when none took it. */
export async function testFcm(userId: string): Promise<number> {
  const c = await load();
  if (!c.app || !c.server) throw errors.validation('Send the two Firebase files first.');
  const devices = await devicesOf(userId);
  if (!devices.length) throw errors.validation('No phone has signed up yet. Open the ClipForge app and turn notifications on.');
  const results = await Promise.allSettled(devices.map((d) => send(c.server!, d, JSON.stringify({ test: true }))));
  const bad = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (bad && results.every((r) => r.status === 'rejected')) throw errors.validation((bad.reason as Error).message);
  return results.filter((r) => r.status === 'fulfilled').length;
}
