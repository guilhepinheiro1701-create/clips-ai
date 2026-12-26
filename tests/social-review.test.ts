/**
 * Revisão: Claude submits a clip with per-platform text, the owner edits it,
 * notes problems and asks for a fix, Claude resolves the notes, and posting
 * goes per platform or to all connected platforms, never twice per platform.
 */
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './stubs/fake-prisma';

vi.mock('@/lib/db', async () => ({ prisma: (await import('./stubs/fake-prisma')).prisma }));

import { setStorage, type StorageService } from '@/storage';
import { addNote, approveReview, getReview, listReview, postFromReview, requestFix, resolveNotes, submitForReview, updateReview } from '@/social/review';
import { applyCaptionEdits } from '@/services/mcp';

const USER = 'user-1';

beforeAll(async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'social-review-'));
  const file = path.join(dir, 'render.mp4');
  await writeFile(file, Buffer.alloc(512, 9));
  setStorage({ toLocalPath: async () => ({ path: file, cleanup: async () => {} }) } as unknown as StorageService);
});

beforeEach(() => {
  db.tables = {
    clip: [{ id: 'clip-1', title: 'Clip title', description: 'Clip description', hashtags: ['gaming'], start: 10, end: 40 }],
    renderJob: [{ id: 'render-1', clipId: 'clip-1', status: 'COMPLETED', progress: 100, outputKey: 'users/u/r.mp4', durationSec: 30, finishedAt: new Date(), errorMessage: null }],
    socialAccount: [
      { id: 'acc-yt', userId: USER, platform: 'youtube', externalId: 'UC1', name: 'GR7', handle: 'gr7.cortes', tokens: 'x', createdAt: new Date() },
      { id: 'acc-ig', userId: USER, platform: 'instagram', externalId: 'IG1', name: 'GR7', handle: 'gr7.cortes', tokens: 'x', createdAt: new Date() },
    ],
  };
  // Posting runs in the background; keep it from reaching any platform here.
  vi.stubGlobal('setTimeout', ((fn: () => void) => 0) as unknown as typeof setTimeout);
});
afterEach(() => vi.unstubAllGlobals());

describe('review queue', () => {
  it('takes Claude’s proposal and the owner’s edits, keeping the other platforms', async () => {
    const item = await submitForReview(USER, {
      clipId: 'clip-1',
      texts: { youtube: { title: 'Proposed', caption: 'Desc', hashtags: ['#shorts', 'gaming'] }, tiktok: { title: '', caption: 'TT', hashtags: [] } },
      message: 'Cut at the reaction.',
    });
    expect(item.status).toBe('pending');
    // In the pattern of the top posts: the subject first and in the title, the feed's tag last.
    expect(item.texts.youtube).toEqual({ title: 'Proposed #gaming', caption: 'Desc', hashtags: ['gaming', 'shorts'] });
    expect(item.render?.ready).toBe(true);

    const edited = await updateReview(USER, item.id, { texts: { youtube: { title: 'Owner title', caption: 'Desc', hashtags: [] } } });
    expect(edited.texts.youtube?.title).toBe('Owner title');
    expect(edited.texts.tiktok?.caption).toBe('TT');

    // Submitting the same clip again updates the same item.
    const again = await submitForReview(USER, { clipId: 'clip-1', message: 'Fixed.' });
    expect(again.id).toBe(item.id);
    expect(again.texts.youtube?.title).toBe('Owner title');
  });

  it('keeps a poll when a screen that knows none saves, takes it off when asked, and posts with it', async () => {
    const words = { title: '', caption: 'Quem foi maior?', hashtags: [] };
    const item = await submitForReview(USER, { clipId: 'clip-1', texts: { instagram: { ...words, poll: ['Salah', "Eto'o"] } } });
    expect((await updateReview(USER, item.id, { texts: { instagram: words } })).texts.instagram?.poll).toEqual(['Salah', "Eto'o"]);
    await postFromReview(USER, item.id, { platforms: ['instagram'] });
    expect(db.tables.socialPost![0]!.options).toMatchObject({ poll: ['Salah', "Eto'o"] });
    expect((await updateReview(USER, item.id, { texts: { instagram: { ...words, poll: [] } } })).texts.instagram?.poll).toEqual([]);
  });

  it('goes to Claude with notes and comes back when they are resolved', async () => {
    const item = await submitForReview(USER, { clipId: 'clip-1' });
    await expect(requestFix(USER, item.id)).rejects.toThrow(/Add a note/);
    await addNote(USER, item.id, { text: 'o rosto sai do quadro', atSec: 12 });
    await addNote(USER, item.id, { text: 'legenda errada' });
    const asked = await requestFix(USER, item.id);
    expect(asked.status).toBe('fix_requested');
    expect((await listReview(USER, 'fix_requested')).map((i) => i.id)).toEqual([item.id]);
    await expect(postFromReview(USER, item.id, { platforms: 'all' })).rejects.toThrow(/waiting for fixes/);

    const [first] = asked.notes;
    const partly = await resolveNotes(USER, item.id, { noteIds: [first!.id], resolution: 'Reframed on the face.' });
    expect(partly.status).toBe('fix_requested');
    const done = await resolveNotes(USER, item.id, { resolution: 'Caption fixed.', message: 'Both fixed, re-rendered.' });
    expect(done.status).toBe('pending');
    expect(done.message).toBe('Both fixed, re-rendered.');
    expect(done.notes.map((n) => [n.status, n.resolution])).toEqual([
      ['resolved', 'Reframed on the face.'],
      ['resolved', 'Caption fixed.'],
    ]);
  });
});

describe('telling the owner', () => {
  it('notifies once for a new item, not when it is sent again while still waiting', async () => {
    await submitForReview(USER, { clipId: 'clip-1' });
    await submitForReview(USER, { clipId: 'clip-1', message: 'Again' });
    expect(db.tables.notification).toHaveLength(1);
    expect(db.tables.notification![0]).toMatchObject({ kind: 'review', data: { clipId: 'clip-1' }, title: 'Clipe novo para revisar' });
    db.tables.reviewItem![0]!.status = 'fix_requested';
    await submitForReview(USER, { clipId: 'clip-1' });
    expect(db.tables.notification!.at(-1)).toMatchObject({ title: 'Correção pronta para revisar' });
  });
});

describe('approving without posting', () => {
  it('approves a reviewed clip for Claude to schedule, and keeps it in the open list', async () => {
    const item = await submitForReview(USER, { clipId: 'clip-1' });
    await addNote(USER, item.id, { text: 'legenda errada' });
    await expect(approveReview(USER, item.id)).rejects.toThrow(/open notes/);
    const noteId = (await getReview(USER, item.id)).notes[0]!.id;
    await resolveNotes(USER, item.id, { noteIds: [noteId], resolution: 'Fixed.' });

    const approved = await approveReview(USER, item.id);
    expect(approved.status).toBe('approved');
    expect(db.tables.socialPost ?? []).toEqual([]);
    expect((await listReview(USER, 'open')).map((i) => i.id)).toEqual([item.id]);
    expect((await listReview(USER, 'approved')).map((i) => i.id)).toEqual([item.id]);

    // Claude schedules it later with the reviewed text.
    const { posts } = await postFromReview(USER, item.id, { platforms: 'all', scheduleAt: new Date('2026-12-10T15:00:00Z') });
    expect(posts.map((p) => p.platform).sort()).toEqual(['instagram', 'youtube']);
  });

  it('needs a finished render, and asks nothing about TikTok, which goes to everyone', async () => {
    db.tables.renderJob![0]!.status = 'RUNNING';
    const item = await submitForReview(USER, { clipId: 'clip-1' });
    await expect(approveReview(USER, item.id)).rejects.toThrow(/not rendered/);
    db.tables.renderJob![0]!.status = 'COMPLETED';
    db.tables.socialAccount!.push({ id: 'acc-tt', userId: USER, platform: 'tiktok', externalId: 'open1', name: 'GR7', handle: 'gr7.cortes', tokens: 'x', createdAt: new Date() });
    expect((await approveReview(USER, item.id)).status).toBe('approved');
  });
});

describe('posting from review', () => {
  it('posts to all connected platforms with the reviewed text, then refuses a repost', async () => {
    const item = await submitForReview(USER, { clipId: 'clip-1', texts: { youtube: { title: 'YT title', caption: 'YT desc', hashtags: ['a'], privacy: 'unlisted' } } });
    const { posts, item: after } = await postFromReview(USER, item.id, { platforms: 'all' });
    expect(posts.map((p) => p.platform).sort()).toEqual(['instagram', 'youtube']);
    const yt = db.tables.socialPost!.find((p) => p.platform === 'youtube')!;
    expect(yt).toMatchObject({ title: 'YT title #a', caption: 'YT desc', hashtags: ['a'], privacy: 'unlisted' });
    // Instagram had no proposal: the clip's own text is used.
    expect(db.tables.socialPost!.find((p) => p.platform === 'instagram')).toMatchObject({ caption: 'Clip description', privacy: null });
    expect(after.posts.youtube?.status).toBe('scheduled');

    await expect(postFromReview(USER, item.id, { platforms: 'all' })).rejects.toThrow(/Nothing left to post/);
    await expect(postFromReview(USER, item.id, { platforms: ['youtube'] })).rejects.toThrow(/already posted or queued/);
  });

  it('needs a connected TikTok account, and never asks who may see the post', async () => {
    const item = await submitForReview(USER, { clipId: 'clip-1' });
    await expect(postFromReview(USER, item.id, { platforms: ['tiktok'] })).rejects.toThrow(/No tiktok account/);
    db.tables.socialAccount!.push({ id: 'acc-tt', userId: USER, platform: 'tiktok', externalId: 'open1', name: 'GR7', handle: 'gr7.cortes', tokens: 'x', createdAt: new Date() });
    await postFromReview(USER, item.id, { platforms: ['tiktok'] });
    expect(db.tables.socialPost!.find((p) => p.platform === 'tiktok')).toMatchObject({ privacy: 'PUBLIC_TO_EVERYONE' });
  });

  it('does not post a clip whose render is not finished', async () => {
    db.tables.renderJob![0]!.status = 'RUNNING';
    const item = await submitForReview(USER, { clipId: 'clip-1' });
    expect((await getReview(USER, item.id)).render?.ready).toBe(false);
    await expect(postFromReview(USER, item.id, { platforms: ['youtube'] })).rejects.toThrow(/not rendered/);
  });
});

describe('caption fixes over MCP', () => {
  it('keeps word timings when the word count stays, and drops them otherwise', () => {
    const cues = [
      { start: 0, end: 1, text: 'ola mundo', words: [{ w: 'ola', s: 0, e: 0.5 }, { w: 'mundo', s: 0.5, e: 1 }] },
      { start: 1, end: 2, text: 'tchau', words: [{ w: 'tchau', s: 1, e: 2 }], emphasis: [0] },
    ];
    const out = applyCaptionEdits(cues, [
      { index: 0, text: 'olá mundo' },
      { index: 1, text: 'até mais' },
    ]);
    expect(out[0]).toEqual({ start: 0, end: 1, text: 'olá mundo', words: [{ w: 'olá', s: 0, e: 0.5 }, { w: 'mundo', s: 0.5, e: 1 }] });
    expect(out[1]).toEqual({ start: 1, end: 2, text: 'até mais' });
    expect(cues[1]!.text).toBe('tchau');
    expect(() => applyCaptionEdits(cues, [{ index: 5, text: 'x' }])).toThrow(/no caption 5/);
  });
});
