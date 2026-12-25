/** Clean openings and endings, and learning from what the audience watched. */
import { describe, expect, it } from 'vitest';
import { trimShowTalk } from '@/ai/edges';
import { isShowTalk } from '@/ai/linguistics';
import { audienceExamples, examplesPrompt, learnEdges, type PostedClip } from '@/ai/taste';
import { isBrokenTitle } from '@/ai/titles';

const lines = (...texts: string[]) => texts.map((text, i) => ({ start: i * 3, end: i * 3 + 3, text }));

describe('show talk', () => {
  it('knows greetings, calls for the next question and goodbyes', () => {
    for (const t of ['Fala galera, beleza?', 'Como que vocês estão?', 'Vamos pra pergunta do nível 3.', 'Deixa o like aí.', 'Valeu, galera!', 'Sejam muito bem-vindos.']) expect(isShowTalk(t), t).toBe(true);
    for (const t of ['Fala isso na minha cara.', 'Eu perdi tudo com 20 anos.', 'O Neymar foi melhor que o Ronaldinho.', 'Tudo que ele falou era mentira.']) expect(isShowTalk(t), t).toBe(false);
  });

  it('opens on the moment and stops on it', () => {
    const l = lines('Como que vocês estão?', 'O padre expulsou o casal.', 'Ela entrou de branco.', 'Ninguém acreditou.', 'E ele parou a missa.', 'Próxima pergunta.');
    expect(trimShowTalk({ start: 0, end: 18 }, l, 8)).toEqual({ start: 3, end: 15 });
  });

  it('leaves an opening that hangs on what came before', () => {
    const l = lines('mas aí ele foi embora', 'O padre expulsou o casal.', 'Ela entrou de branco.', 'Ninguém acreditou.', 'Ele parou a missa.');
    expect(trimShowTalk({ start: 0, end: 15 }, l, 8).start).toBe(3);
  });

  it('never makes a stub, and keeps a clean clip as it is', () => {
    const l = lines('Fala galera, beleza?', 'O padre expulsou o casal.', 'Ninguém acreditou.');
    expect(trimShowTalk({ start: 0, end: 9 }, l, 8)).toEqual({ start: 0, end: 9 });
    const clean = lines('O padre expulsou o casal.', 'Ela entrou de branco.', 'Ninguém acreditou.', 'Ele parou a missa.');
    expect(trimShowTalk({ start: 0, end: 12 }, clean, 5)).toEqual({ start: 0, end: 12 });
  });
});

describe('edge habits', () => {
  it('ignores clips that were cut again somewhere else', () => {
    expect(learnEdges(Array.from({ length: 40 }, () => ({ startDelta: -60, endDelta: -45 })), 'video')).toBeNull();
  });
});

describe('what the audience watched', () => {
  const post = (views: number, i: number, platform = 'youtube'): PostedClip => ({ platform, views, title: `T${i}`, durationSec: 30, excerpt: `clip number ${i} on ${platform} with enough words to be shown to the judge` });

  it('compares shown clips only: one the network never showed judges nothing', () => {
    const posts = [2000, 1800, 1000, 1000, 1000, 1000, 400, 300, 2, 1, 5].map((v, i) => post(v, i));
    const { watched, ignored } = audienceExamples(posts);
    expect(watched.map((w) => w.title)).toEqual(['T0, 30 s, 2000 views', 'T1, 30 s, 1800 views']);
    expect(ignored.map((w) => w.title)).toEqual(['T7, 30 s, 300 views', 'T6, 30 s, 400 views']);
  });

  it('says nothing from a handful of posts', () => {
    expect(audienceExamples([2000, 100, 300].map((v, i) => post(v, i)))).toEqual({ watched: [], ignored: [] });
  });

  it('reaches the judge even with no verdicts of the owner', () => {
    const e = { title: 'T', excerpt: 'x'.repeat(50) };
    expect(examplesPrompt({ kept: [], rejected: [], watched: [e, e], ignored: [] })).toContain('WATCHED');
    expect(examplesPrompt({ kept: [], rejected: [], watched: [], ignored: [] })).toBeNull();
  });
});

describe('titles', () => {
  it('refuses damaged and cut ones', () => {
    expect(isBrokenTitle('A reda\uFFFDo do ENEM')).toBe(true);
    expect(isBrokenTitle('O padre expulsou o casal de')).toBe(true);
    expect(isBrokenTitle('O padre expulsou o casal no altar')).toBe(false);
  });
});
