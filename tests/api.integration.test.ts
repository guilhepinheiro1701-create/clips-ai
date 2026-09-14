/**
 * API integration tests.
 *
 * These run against a live server (`npm start` or `npm run dev`) and exercise
 * the boundaries that unit tests cannot: real auth cookies, real HTTP status
 * codes, real authorisation between two accounts, and the concurrency guards
 * that only mean anything when several requests land at once.
 *
 * The suite skips itself when no server is listening, so `npm test` still
 * passes on a machine that is only running the unit tests.
 */
import { beforeAll, describe, expect, it } from 'vitest';

const BASE = process.env.TEST_BASE_URL ?? 'http://localhost:3000';

async function serverIsUp(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/api/auth/me`, { signal: AbortSignal.timeout(2500) });
    return res.ok || res.status === 401;
  } catch {
    return false;
  }
}

const up = await serverIsUp();

/** A tiny cookie-jar client, so each test can act as a distinct user. */
function createClient() {
  let cookie = '';

  return {
    get cookie() {
      return cookie;
    },
    async request(path: string, init: RequestInit = {}): Promise<{ status: number; body: any }> {
      const res = await fetch(`${BASE}${path}`, {
        ...init,
        headers: {
          ...(init.body ? { 'content-type': 'application/json' } : {}),
          ...(cookie ? { cookie } : {}),
          ...init.headers,
        },
        redirect: 'manual',
      });

      const setCookie = res.headers.getSetCookie?.() ?? [];
      for (const c of setCookie) {
        const pair = c.split(';')[0];
        if (pair.startsWith('clipforge_session=')) cookie = pair;
      }

      const text = await res.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = text;
      }
      return { status: res.status, body };
    },
    post(path: string, data?: unknown) {
      return this.request(path, { method: 'POST', body: data === undefined ? undefined : JSON.stringify(data) });
    },
    patch(path: string, data: unknown) {
      return this.request(path, { method: 'PATCH', body: JSON.stringify(data) });
    },
    del(path: string) {
      return this.request(path, { method: 'DELETE' });
    },
  };
}

function uniqueEmail(tag: string) {
  return `test-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

const OPTIONS = {
  language: 'en',
  clipCount: '3' as const,
  durationPreset: '15-30' as const,
  aspectRatio: '9:16' as const,
  captionPreset: 'viral',
  intensity: 'balanced' as const,
  focus: 'podcast' as const,
  weights: {},
  applyBrandKit: true,
};

describe.runIf(up)('API integration', () => {
  let alice: ReturnType<typeof createClient>;
  let bob: ReturnType<typeof createClient>;
  let aliceProjectId: string;

  beforeAll(async () => {
    alice = createClient();
    bob = createClient();

    const a = await alice.post('/api/auth/signup', {
      name: 'Alice',
      email: uniqueEmail('alice'),
      password: 'correct horse battery',
    });
    expect(a.status, JSON.stringify(a.body)).toBe(201);

    const b = await bob.post('/api/auth/signup', {
      name: 'Bob',
      email: uniqueEmail('bob'),
      password: 'another good password',
    });
    expect(b.status).toBe(201);

    const project = await alice.post('/api/projects', { name: 'Alice project', options: OPTIONS });
    expect(project.status).toBe(201);
    aliceProjectId = project.body.project.id;
  }, 60_000);

  describe('authentication', () => {
    it('rejects a signup with a weak password', async () => {
      const client = createClient();
      const res = await client.post('/api/auth/signup', {
        name: 'Weak',
        email: uniqueEmail('weak'),
        password: 'short',
      });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('validation_error');
    });

    it('rejects a signup with a malformed email', async () => {
      const client = createClient();
      const res = await client.post('/api/auth/signup', {
        name: 'Bad',
        email: 'not-an-email',
        password: 'a good long password',
      });
      expect(res.status).toBe(422);
    });

    it('refuses a duplicate email', async () => {
      const email = uniqueEmail('dupe');
      const first = createClient();
      const second = createClient();
      expect((await first.post('/api/auth/signup', { name: 'A', email, password: 'password one two' })).status).toBe(201);
      const res = await second.post('/api/auth/signup', { name: 'B', email, password: 'password one two' });
      expect(res.status).toBe(409);
      expect(res.body.error.message).toMatch(/already exists/i);
    });

    it('does not reveal whether an email exists', async () => {
      const client = createClient();
      const unknown = await client.post('/api/auth/login', {
        email: uniqueEmail('ghost'),
        password: 'whatever password',
      });
      expect(unknown.status).toBe(401);
      expect(unknown.body.error.message).toBe('That email and password do not match.');
    });

    it('requires a session for protected endpoints', async () => {
      const anon = createClient();
      for (const path of ['/api/dashboard', '/api/projects', '/api/analytics', '/api/settings']) {
        const res = await anon.request(path);
        expect(res.status, path).toBe(401);
      }
    });
  });

  describe('projects', () => {
    it('creates a project and returns it in the list', async () => {
      const list = await alice.request('/api/projects');
      expect(list.status).toBe(200);
      expect(list.body.items.some((p: { id: string }) => p.id === aliceProjectId)).toBe(true);
      expect(list.body.pagination.total).toBeGreaterThan(0);
    });

    it('validates the create payload', async () => {
      const res = await alice.post('/api/projects', { name: '', options: OPTIONS });
      expect(res.status).toBe(422);
    });

    it('normalises duration bounds from the preset', async () => {
      const res = await alice.post('/api/projects', {
        name: 'Duration check',
        options: { ...OPTIONS, durationPreset: '60-90' },
      });
      expect(res.status).toBe(201);
      const detail = await alice.request(`/api/projects/${res.body.project.id}`);
      expect(detail.body.project.options.minDurationSec).toBe(60);
      expect(detail.body.project.options.maxDurationSec).toBe(90);
      await alice.del(`/api/projects/${res.body.project.id}`);
    });

    it('refuses to start processing with no video attached', async () => {
      const res = await alice.post(`/api/projects/${aliceProjectId}/process`);
      expect(res.status).toBe(422);
      expect(res.body.error.message).toMatch(/upload a video/i);
    });

    it('paginates', async () => {
      const res = await alice.request('/api/projects?page=1&pageSize=1');
      expect(res.status).toBe(200);
      expect(res.body.items.length).toBeLessThanOrEqual(1);
      expect(res.body.pagination.pageSize).toBe(1);
    });

    it('rejects an out-of-range page size', async () => {
      const res = await alice.request('/api/projects?pageSize=9999');
      expect(res.status).toBe(422);
    });
  });

  describe('authorization between accounts', () => {
    it('hides another account\'s project behind a 404', async () => {
      const res = await bob.request(`/api/projects/${aliceProjectId}`);
      expect(res.status).toBe(404);
    });

    it('refuses to mutate another account\'s project', async () => {
      expect((await bob.patch(`/api/projects/${aliceProjectId}`, { name: 'stolen' })).status).toBe(404);
      expect((await bob.del(`/api/projects/${aliceProjectId}`)).status).toBe(404);
    });

    it('refuses to start another account\'s job', async () => {
      const res = await bob.post(`/api/projects/${aliceProjectId}/process`);
      expect(res.status).toBe(404);
    });

    it('will not stream another account\'s source video', async () => {
      const res = await bob.request(`/api/projects/${aliceProjectId}/source`);
      expect(res.status).toBe(404);
    });

    it('keeps project lists separate', async () => {
      const bobList = await bob.request('/api/projects');
      expect(bobList.body.items.some((p: { id: string }) => p.id === aliceProjectId)).toBe(false);
    });
  });

  describe('uploads', () => {
    it('rejects an unsupported extension', async () => {
      const res = await alice.request(`/api/projects/${aliceProjectId}/upload`, {
        method: 'POST',
        headers: {
          'x-file-name': 'notes.txt',
          'x-file-type': 'text/plain',
          'x-file-size': '10',
          'content-type': 'text/plain',
        },
        body: 'not a video',
      });
      expect(res.status).toBe(415);
      expect(res.body.error.code).toBe('invalid_format');
    });

    it('rejects a non-video renamed as .mp4, by magic bytes', async () => {
      const junk = Buffer.alloc(40_000, 0x41);
      const res = await alice.request(`/api/projects/${aliceProjectId}/upload`, {
        method: 'POST',
        headers: {
          'x-file-name': 'fake.mp4',
          'x-file-type': 'video/mp4',
          'x-file-size': String(junk.length),
          'content-type': 'video/mp4',
        },
        body: junk,
      });
      expect(res.status).toBe(415);
      expect(res.body.error.message).toMatch(/not a recognised video container/i);
    });

    it('requires the filename header', async () => {
      const res = await alice.request(`/api/projects/${aliceProjectId}/upload`, {
        method: 'POST',
        headers: { 'content-type': 'video/mp4' },
        body: Buffer.alloc(100),
      });
      expect(res.status).toBe(422);
    });
  });

  describe('URL import safety', () => {
    const blocked = [
      'http://127.0.0.1:5432/video.mp4',
      'http://169.254.169.254/latest/meta-data/',
      'http://localhost/video.mp4',
      'http://10.0.0.1/video.mp4',
      'http://192.168.1.1/video.mp4',
    ];

    for (const url of blocked) {
      it(`refuses ${url}`, async () => {
        const res = await alice.post(`/api/projects/${aliceProjectId}/import`, { url });
        expect(res.status).toBe(422);
        expect(res.body.error.message).toMatch(/private|internal|cannot be imported/i);
      });
    }

    it('refuses a non-http scheme', async () => {
      const res = await alice.post(`/api/projects/${aliceProjectId}/import`, { url: 'file:///etc/passwd' });
      expect(res.status).toBe(422);
    });

    it('routes a platform link to the extractor, not to the file fetcher', async () => {
      // The YouTube *homepage*, deliberately: it is on a supported host, so it
      // proves the routing, and it holds no video, so neither outcome starts a
      // real download from a test run.
      const res = await alice.post(`/api/projects/${aliceProjectId}/import`, {
        url: 'https://www.youtube.com/',
      });

      // Two legitimate outcomes, depending on whether yt-dlp is installed on
      // the machine running this. Which one is not the point; that the link is
      // *handled* rather than turned away for being a platform link is.
      expect([422, 503]).toContain(res.status);
      if (res.status === 503) {
        expect(res.body.error.code).toBe('importer_unavailable');
        expect(`${res.body.error.action} ${res.body.error.message}`).toMatch(/yt-dlp/i);
      } else {
        expect(res.body.error.action).toMatch(/single video|upload the file directly/i);
      }
      // What it must never be again is the old refusal.
      expect(res.body.error.message).not.toMatch(/terms of service/i);
    });
  });

  describe('supporting resources', () => {
    it('reports capabilities honestly', async () => {
      const res = await alice.request('/api/capabilities');
      expect(res.status).toBe(200);
      expect(typeof res.body.capabilities.demoMode).toBe('boolean');
      expect(typeof res.body.capabilities.ffmpeg).toBe('boolean');
      // Demo mode must always come with a stated reason.
      if (res.body.capabilities.demoMode) {
        expect(res.body.capabilities.reasons.length).toBeGreaterThan(0);
      }
    });

    it('seeds the caption presets for a new account', async () => {
      const res = await alice.request('/api/caption-styles');
      expect(res.status).toBe(200);
      const keys = res.body.presets.map((p: { key: string }) => p.key);
      expect(keys).toEqual(expect.arrayContaining(['viral', 'karaoke', 'podcast']));
      expect(res.body.styles.length).toBeGreaterThan(0);
    });

    it('gives a new account a default brand kit', async () => {
      const res = await alice.request('/api/brand-kits');
      expect(res.status).toBe(200);
      expect(res.body.brandKits.length).toBeGreaterThan(0);
      expect(res.body.brandKits.some((k: { isDefault: boolean }) => k.isDefault)).toBe(true);
    });

    it('reports an empty analytics state rather than fake numbers', async () => {
      const fresh = createClient();
      await fresh.post('/api/auth/signup', {
        name: 'Fresh',
        email: uniqueEmail('fresh'),
        password: 'yet another password',
      });
      const res = await fresh.request('/api/analytics');
      expect(res.status).toBe(200);
      expect(res.body.hasData).toBe(false);
      expect(res.body.summary.clips).toBe(0);
      expect(res.body.summary.averageScore).toBeNull();
    });

    it('starts a new account with an empty dashboard', async () => {
      const fresh = createClient();
      await fresh.post('/api/auth/signup', {
        name: 'Fresh2',
        email: uniqueEmail('fresh2'),
        password: 'password for fresh two',
      });
      const res = await fresh.request('/api/dashboard');
      expect(res.status).toBe(200);
      expect(res.body.stats.projects).toBe(0);
      expect(res.body.recentProjects).toEqual([]);
    });

    it('rejects an invalid settings payload', async () => {
      const res = await alice.patch('/api/settings', { defaultAspect: '4:3' });
      expect(res.status).toBe(422);
    });

    it('persists settings changes', async () => {
      const res = await alice.patch('/api/settings', { defaultAspect: '1:1', defaultClipCount: '10' });
      expect(res.status).toBe(200);
      expect(res.body.settings.defaultAspect).toBe('1:1');
      const read = await alice.request('/api/settings');
      expect(read.body.settings.defaultClipCount).toBe('10');
    });
  });

  describe('session lifecycle', () => {
    it('invalidates the session on logout', async () => {
      const client = createClient();
      await client.post('/api/auth/signup', {
        name: 'Logout',
        email: uniqueEmail('logout'),
        password: 'a password to log out',
      });
      expect((await client.request('/api/dashboard')).status).toBe(200);
      await client.post('/api/auth/logout');
      expect((await client.request('/api/dashboard')).status).toBe(401);
    });

    it('rejects a forged session cookie', async () => {
      const res = await fetch(`${BASE}/api/dashboard`, {
        headers: { cookie: 'clipforge_session=not-a-real-token' },
      });
      expect(res.status).toBe(401);
    });
  });
});

describe.runIf(!up)('API integration (skipped)', () => {
  it('needs a running server', () => {
    console.warn(`No server at ${BASE} — start one with \`npm start\` to run the API integration tests.`);
    expect(true).toBe(true);
  });
});
