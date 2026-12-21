/**
 * A stand-in for umbrelOS + ClipForge, for trying the app without touching the real queue or schedule.
 *   node tools/mock-server.mjs          then connect the emulator to 10.0.2.2
 * Port 8794 is ClipForge behind Umbrel's login, port 2000 is the login page (any password works).
 * Media comes from tools/mock-media (see README). Everything lives in memory.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const media = path.join(import.meta.dirname, 'mock-media');
const PORT = 8794;
const H = 3600e3;
const now = Date.now();
const at = (hours) => new Date(now + hours * H).toISOString();
const clips = [
  ['The shot nobody believed', 'He called it three seconds before it happened.', 91],
  ['Chat made me do this', 'Never read donations mid-boss.', 84],
  ['One HP, no sound, one try', 'The quietest clutch of the whole stream.', 88],
  ['I was not ready for that jump', 'Watch the chair.', 76],
  ['Explaining the plan vs the plan', 'It lasted eleven seconds.', 81],
  ['This door has been here all along', 'Two hours. The door was behind me.', 73],
].map(([title, hook, total], i) => ({
  id: `c${i}`, projectId: i < 4 ? 'p0' : 'p1', projectName: i < 4 ? 'Friday night stream' : 'Horror marathon, part 2', status: 'RENDERED',
  start: 2, end: 10, durationSec: 24 + i * 7, title, hook, description: `${hook} Full stream on the channel.`,
  reason: 'A clear setup, a surprise inside the first three seconds and a loud reaction. It stands on its own without the rest of the stream.',
  hashtags: ['gaming', 'shorts', 'clutch'], thumbnailKey: `posters/${i}.jpg`, favorite: i === 2, createdAt: at(-i * 5),
  score: { total }, render: { id: `r${i}`, status: 'COMPLETED', progress: 100, outputKey: `renders/${i % 2}.mp4` },
}));
clips[3] = { ...clips[3], status: 'READY', render: null };
const text = (c, privacy) => ({ title: c.title, caption: c.description, hashtags: c.hashtags, ...(privacy ? { privacy } : {}) });
const posts = [
  ['c4', 'youtube', 'scheduled', 3.4], ['c4', 'tiktok', 'scheduled', 3.4], ['c4', 'instagram', 'scheduled', 3.4],
  ['c5', 'youtube', 'scheduled', 27], ['c5', 'instagram', 'scheduled', 51], ['c2', 'youtube', 'scheduled', 75], ['c2', 'tiktok', 'scheduled', 99],
  ['c1', 'youtube', 'published', -20, 'https://youtube.com/shorts/mock'], ['c1', 'tiktok', 'published', -20],
  ['c0', 'instagram', 'failed', -44, null, 'Instagram refused the video: the access token has expired. Connect the account again.'],
].map(([clipId, platform, status, h, url = null, error = null], i) => {
  const c = clips.find((x) => x.id === clipId);
  return { id: `post${i}`, clipId, clipTitle: c.title, projectId: c.projectId, platform, accountName: 'Demo channel', title: c.title, caption: c.description, hashtags: c.hashtags,
    privacy: platform === 'youtube' ? 'public' : null, status, scheduledAt: at(h), publishedAt: status === 'published' ? at(h) : null, url, error };
});
const active = ['scheduled', 'posting', 'processing', 'published'];
const review = [[0, 'pending'], [1, 'pending'], [2, 'pending'], [5, 'fix_requested'], [4, 'approved']].map(([i, status]) => ({
  id: `rev${i}`, status, updatedAt: at(-i), clip: { ...clips[i], score: clips[i].score.total }, render: clips[i].render,
  message: 'Tightened the opening by 1.2 s and moved the caption up, clear of the Shorts buttons. The joke now lands at 0:06.',
  texts: { youtube: text(clips[i], 'public'), tiktok: text(clips[i]), instagram: text(clips[i]) },
  notes: i === 5 ? [{ id: 'n1', atSec: 4.2, text: 'Music drowns the voice here.', status: 'open' }] : i === 1 ? [{ id: 'n0', atSec: 3, text: 'Caption covers my face.', status: 'resolved', resolution: 'Moved to the lower third.' }] : [],
}));
const withPosts = (r) => ({ ...r, posts: Object.fromEntries(['youtube', 'tiktok', 'instagram'].map((p) => [p, posts.find((x) => x.clipId === r.clip.id && x.platform === p && x.status !== 'cancelled') ?? null])) });
const started = Date.now();
const job = () => ({ id: 'j', projectId: 'p2', status: 'RUNNING', stage: 'ANALYZING', progress: Math.min(96, 41 + (Date.now() - started) / 4000), elapsedSec: 731 + Math.round((Date.now() - started) / 1000), errorMessage: null, steps: [
  ['validate', 'Check the video', 'COMPLETED'], ['audio', 'Extract audio', 'COMPLETED'], ['transcribe', 'Transcribe speech', 'COMPLETED'], ['analyze', 'Find the best moments', 'RUNNING'], ['clips', 'Cut the clips', 'PENDING'], ['reframe', 'Reframe to vertical', 'PENDING'],
].map(([key, label, status]) => ({ key, label, status, progress: status === 'RUNNING' ? 62 : 0 })) });
const projects = () => [
  ['p2', 'Speedrun attempts, December', 'PROCESSING', 0], ['p0', 'Friday night stream', 'READY', 4], ['p1', 'Horror marathon, part 2', 'READY', 2], ['p3', 'Podcast with the editor', 'FAILED', 0],
].map(([id, name, status, clipCount], i) => ({ id, name, status, clipCount, createdAt: at(-i * 30), errorMessage: status === 'FAILED' ? 'The video has no audio track.' : null,
  video: { durationSec: 7200 + i * 913, posterKey: `posters/w${i % 2}.jpg` }, job: status === 'PROCESSING' ? job() : null }));

const accounts = [['a1', 'youtube', 'demochannel'], ['a2', 'tiktok', 'demo'], ['a3', 'instagram', 'demo.clips']].map(([id, platform, handle]) => ({ id, platform, name: 'Demo channel', handle, lastError: null }));

function file(req, res, name) {
  const full = path.join(media, path.normalize(name).replace(/^([.][.][\\/])+/, ''));
  if (!full.startsWith(media) || !fs.existsSync(full)) return send(res, 404, { error: { message: 'No such file.' } });
  const size = fs.statSync(full).size;
  const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
  const [from, to] = range ? [+range[1], range[2] ? +range[2] : size - 1] : [0, size - 1];
  res.writeHead(range ? 206 : 200, { 'content-type': full.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg', 'accept-ranges': 'bytes', 'content-length': to - from + 1, ...(range ? { 'content-range': `bytes ${from}-${to}/${size}` } : {}) });
  fs.createReadStream(full, { start: from, end: to }).pipe(res);
}
const send = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const fail = (res, message) => send(res, 409, { error: { code: 'CONFLICT', message } });

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  let raw = ''; for await (const chunk of req) raw += chunk;
  if (p === '/umbrel_/api/v1/auth/handoff') { res.writeHead(302, { 'set-cookie': 'UMBREL_APP_SESSION=mock; Path=/; HttpOnly; SameSite=Lax', location: '/' }); return res.end(); }
  if (!/UMBREL_APP_SESSION=mock/.test(req.headers.cookie ?? '')) { res.writeHead(302, { location: `http://${url.hostname}:2000/app-auth?origin=host&app=clips&path=${encodeURIComponent(p)}` }); return res.end(); }
  if (!p.startsWith('/api/')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<h1>ClipForge</h1>'); }
  console.log(req.method, p + url.search, raw);
  const [, , a, b, c, d] = p.split('/');
  const body = raw && req.method !== 'GET' ? JSON.parse(raw) : {};
  if (a === 'files') return file(req, res, p.slice('/api/files/'.length));
  if (a === 'auth') return send(res, 200, { user: { id: 'u', name: 'Demo' } });
  if (a === 'dashboard') return send(res, 200, { stats: { projects: 4, processing: 1, clips: 38, rendered: 21, storageBytes: 1 }, activeJobs: [{ ...job(), project: { name: 'Speedrun attempts, December' } }] });
  if (a === 'projects') {
    if (!b) return send(res, 200, { items: projects(), pagination: { page: 1, total: 4, hasMore: false } });
    if (c === 'source') return file(req, res, 'source.mp4');
    if (c === 'job') return send(res, 200, { job: b === 'p2' ? job() : null });
    return send(res, 200, { project: projects().find((x) => x.id === b), clips: clips.filter((x) => x.projectId === b) });
  }
  if (a === 'clips') {
    if (!b) return send(res, 200, { items: clips.filter((x) => x.render), pagination: {} });
    const clip = clips.find((x) => x.id === b);
    if (req.method === 'PATCH') Object.assign(clip, body);
    return send(res, 200, { clip });
  }
  if (a === 'review') {
    if (!b) return send(res, 200, { items: review.map(withPosts) });
    const item = review.find((x) => x.id === b);
    if (req.method === 'PATCH') Object.assign(item.texts, body.texts);
    if (c === 'notes' && req.method === 'POST') item.notes.push({ id: `n${Date.now()}`, atSec: body.atSec ?? null, text: body.text, status: 'open' });
    if (c === 'notes' && req.method === 'DELETE') item.notes = item.notes.filter((n) => n.id !== d);
    if (c === 'fix') item.status = 'fix_requested';
    if (c === 'approve') { if (!item.texts.tiktok.privacy) return fail(res, 'Choose who can see the TikTok post first (TikTok has no default).'); item.status = 'approved'; }
    if (c === 'post') add(item.clip.id, body.platforms, body.scheduleAt);
    return send(res, 200, { item: withPosts(item) });
  }
  if (a === 'social') {
    if (!b) return send(res, 200, { accounts });
    if (b === 'accounts') return send(res, 200, { creator: { privacy_level_options: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'] } });
    if (c) { const post = posts.find((x) => x.id === c); post.status = body.action === 'cancel' ? 'cancelled' : 'posting'; post.error = null; return send(res, 200, { post }); }
    if (req.method === 'POST') return send(res, 201, { posts: add(body.clipId, body.targets.map((t) => accounts.find((x) => x.id === t.accountId).platform), body.scheduleAt) });
    const of = url.searchParams.get('clipId');
    return send(res, 200, { posts: posts.filter((x) => !of || x.clipId === of) });
  }
  // Viewx: the server's own forecast for a fixed sample account (app/src/test/resources/viewx-report.json).
  if (a === 'viewx' || (a === 'settings' && b === 'viewx')) {
    const report = JSON.parse(fs.readFileSync(new URL('../app/src/test/resources/viewx-report.json', import.meta.url), 'utf8'));
    if (a === 'settings' && req.method === 'POST') return send(res, 200, { sent: true });
    if (a === 'settings') return send(res, 200, report.status);
    if (b === 'sync') return send(res, 200, { sync: { scope: 'account', campaigns: 1, boards: 1, authExpired: false } });
    return send(res, 200, report);
  }
  send(res, 404, { error: { message: 'Not found.' } });
}).listen(PORT);

function add(clipId, platforms, when) {
  const clip = clips.find((x) => x.id === clipId);
  const fresh = platforms.filter((p) => !posts.some((x) => x.clipId === clipId && x.platform === p && active.includes(x.status))).map((platform) => ({
    id: `post${posts.length}-${platform}`, clipId, clipTitle: clip.title, projectId: clip.projectId, platform, accountName: 'Demo channel', title: clip.title, caption: clip.description,
    hashtags: clip.hashtags, privacy: null, status: when ? 'scheduled' : 'posting', scheduledAt: when ?? new Date().toISOString(), publishedAt: null, url: null, error: null }));
  posts.push(...fresh);
  return fresh;
}

http.createServer((req, res) => {
  const host = req.headers.host.split(':')[0];
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<meta name=viewport content="width=device-width"><body style="margin:0;height:100vh;display:grid;place-items:center;background:#15151b;color:#fff;font:16px system-ui">
    <form method=post action="http://${host}:${PORT}/umbrel_/api/v1/auth/handoff" style="display:grid;gap:14px;width:260px;text-align:center"><b style="font-size:22px">Mock Umbrel login</b>
    <input type=password placeholder=Password style="padding:14px;border-radius:12px;border:0"><button style="padding:14px;border-radius:12px;border:0">Log in</button></form>`);
}).listen(2000);
console.log('Mock ClipForge on :8794, mock Umbrel login on :2000');
