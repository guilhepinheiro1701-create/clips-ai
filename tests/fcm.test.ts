/** Google's push: the two Firebase files, encryption for the phone, and what is sent when. */
import { createDecipheriv, generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './stubs/fake-prisma';

vi.mock('@/lib/db', async () => ({ prisma: (await import('./stubs/fake-prisma')).prisma }));

import { appSide, bundle, dropDevice, fcmState, pack, pushNews, readFile, removeFcm, saveDevice, saveFiles, testFcm } from '@/services/fcm';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const service = (project_id = 'clipforge-x') => JSON.stringify({ type: 'service_account', project_id, client_email: 'a@b.iam', private_key: privateKey, token_uri: 'https://evil.example/token' });
const google = (pkg = 'app.clipforge.android.debug', project_id = 'clipforge-x') =>
  JSON.stringify({ project_info: { project_id, project_number: '123' }, client: [{ client_info: { mobilesdk_app_id: '1:123:android:ab', android_client_info: { package_name: pkg } }, api_key: [{ current_key: 'AIza' }] }] });

const key = randomBytes(32).toString('base64');
const phone = (over = {}) => ({ token: 'token-1234567890123456', key, name: 'Moto', kinds: ['published', 'draft', 'failed', 'review'], waitAll: false, ...over });
const open = (c: string) => {
  const raw = Buffer.from(c, 'base64');
  const d = createDecipheriv('aes-256-gcm', Buffer.from(key, 'base64'), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(-16));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(12, -16)), d.final()]).toString('utf8'));
};
const news = (id: string, kind: string, data: object = {}, over: object = {}) => ({ id, userId: 'u', kind, title: `T ${id}`, body: 'segredo', href: null, level: 'INFO', data, createdAt: new Date(), readAt: null, ...over }) as never;

let sent: Array<{ url: string; body: string }> = [];
const google200 = (reply: () => Response = () => Response.json({ name: 'ok' })) =>
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    sent.push({ url, body: String(init.body) });
    return url.includes('oauth2') ? Response.json({ access_token: 'at', expires_in: 3600 }) : reply();
  }));
const messages = () => sent.filter((s) => s.url.includes('messages:send')).map((s) => JSON.parse(s.body).message);

beforeEach(() => { db.tables = {}; sent = []; google200(); });
afterEach(() => vi.unstubAllGlobals());

describe('the Firebase files', () => {
  it('knows them apart, in any order, and keeps the key sealed', async () => {
    await saveFiles([service()]);
    expect(await appSide()).toBeNull();
    expect(await fcmState('u')).toMatchObject({ hasApp: false, hasKey: true });
    await saveFiles([google()]);
    expect(await appSide()).toEqual({ projectId: 'clipforge-x', senderId: '123', appId: '1:123:android:ab', apiKey: 'AIza' });
    expect(JSON.stringify(db.tables.appSetting)).not.toContain('PRIVATE KEY');
    expect(JSON.stringify(await fcmState('u'))).not.toContain('PRIVATE');
    await removeFcm();
    expect(await fcmState('u')).toMatchObject({ project: null });
  });

  it('refuses the wrong package, other files and mixed projects', async () => {
    expect(() => readFile(google('com.other'))).toThrow(/app\.clipforge\.android\.debug/);
    for (const bad of ['oi', '{}', 'null', '[]']) expect(() => readFile(bad)).toThrow(/not from Firebase/);
    await expect(saveFiles([google(undefined, 'project-a'), service('project-b')])).rejects.toThrow(/different/);
  });
});

describe('sending', () => {
  const ready = async (over = {}) => { await saveFiles([service(), google()]); await saveDevice('u', phone(over)); };

  it('sends what only the phone can read, signed for Google itself', async () => {
    await ready();
    await pushNews(news('n1', 'review', { clipId: 'c' }));
    const [m] = messages();
    expect(m).toMatchObject({ token: phone().token, android: { priority: 'HIGH' } });
    expect(JSON.stringify(m)).not.toMatch(/segredo|T n1/);
    expect(open(m.data.c).items[0]).toMatchObject({ id: 'n1', kind: 'review', body: 'segredo', data: { clipId: 'c' } });
    const auth = sent.find((s) => s.url.includes('token'))!;
    expect(auth.url).toBe('https://oauth2.googleapis.com/token');
    const [h, p, s] = new URLSearchParams(auth.body).get('assertion')!.split('.');
    expect(verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s!, 'base64url'))).toBe(true);
  });

  it('leaves out kinds the phone does not want, and other people', async () => {
    await ready();
    await pushNews(news('n1', 'render'));
    await pushNews(news('n2', 'review', {}, { userId: 'someone' }));
    expect(messages()).toEqual([]);
  });

  it('waits for every network, then tells of all in one message', async () => {
    await ready({ waitAll: true });
    const first = news('a', 'published', { clipId: 'c', platform: 'youtube', waiting: ['tiktok'] });
    const last = news('b', 'draft', { clipId: 'c', platform: 'tiktok', waiting: [] });
    db.tables.notification = [first];
    await pushNews(first);
    expect(messages()).toEqual([]);
    db.tables.notification = [first, last];
    await pushNews(last);
    expect(messages()).toHaveLength(1);
    expect(open(messages()[0].data.c).items.map((i: { id: string }) => i.id)).toEqual(['a', 'b']);
    expect(bundle(news('x', 'review', { clipId: 'c', waiting: ['tiktok'] }), [])).toHaveLength(1);
  });

  it('forgets a phone that uninstalled the app, and says why a test failed', async () => {
    await ready();
    google200(() => Response.json({ error: { message: 'gone', details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 }));
    await expect(testFcm('u')).rejects.toThrow(/gone/);
    expect((await fcmState('u')).devices).toEqual([]);
    await expect(testFcm('u')).rejects.toThrow(/No phone/);
  });

  it('keeps one entry per phone when its token changes', async () => {
    await ready();
    await saveDevice('u', phone({ token: 'another-token-123456789' }));
    expect((await fcmState('u')).devices).toHaveLength(1);
    await dropDevice('u', 'another-token-123456789');
    expect((await fcmState('u')).devices).toEqual([]);
  });

  it('fits in what Google takes', () => {
    const big = (id: string) => news(id, 'failed', { clipId: 'c', url: 'https://x/'.padEnd(200, 'y') }, { title: '😂'.repeat(100), body: '😂'.repeat(500) });
    for (const list of [[big('1')], [big('1'), big('2'), big('3'), big('4')]]) {
      const text = pack(list);
      expect(Math.ceil((Buffer.byteLength(text) + 28) / 3) * 4).toBeLessThan(4000);
      expect(JSON.parse(text).items.at(-1).id).toBe(String(list.length));
    }
  });
});
