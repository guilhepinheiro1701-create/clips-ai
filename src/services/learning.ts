/**
 * Learning presets (Settings > Learning).
 *
 * A preset is a set of examples the owner wants results like ("want") or
 * unlike ("avoid"): links to shorts or long videos, or plain text. Each link
 * is downloaded (audio only), transcribed, and the AI rates it 0-1 on the same
 * factors the clip scorer uses. From those ratings come the preset's
 * "neurons": one multiplier per factor, applied to a project's score weights
 * when the project uses the preset. The owner can set any neuron by hand.
 * The examples' text is also shown to the AI judge, like the clips a user
 * kept, and an AI-written summary says what the preset is after.
 *
 * Examples are analysed one at a time in this process, in the order added;
 * ones left half-done by a restart are picked up again at start.
 */
import 'server-only';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { JobStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { fromJsonOr, toJson } from '@/lib/json';
import { clamp, round } from '@/lib/utils';
import { SCORE_FACTOR_LABELS, STREAM_SCORE_FACTORS, type ProcessingOptions } from '@/types';
import { resolveAIProvider, resolveTranscriptionProvider } from '@/ai/registry';
import { unloadOllamaModel } from '@/ai/providers/ollama';
import { fetchRemoteMetadata, runYtDlp } from '@/video/ytdlp';
import { runCommand } from '@/video/process';
import { getStorage } from '@/storage';
import type { ClipExamples } from '@/ai/taste';
import { readPresetParams, type PresetParams } from '@/lib/preset-params';

export const FACTORS = Object.keys(SCORE_FACTOR_LABELS) as Array<keyof typeof SCORE_FACTOR_LABELS>;
/**
 * Every neuron a preset has: the clip factors the AI rates examples on, and
 * the live-stream signals (chat, voice, the AI watching), which only a live
 * has and which are set by hand.
 */
export const NEURON_FACTORS: string[] = [...FACTORS, ...STREAM_SCORE_FACTORS];

/** The part of a long video that is listened to: enough to know its style. */
const LISTEN_SEC = 20 * 60;
/** Characters of transcript kept per example (shown to the judge, rated by the AI). */
const TEXT_CHARS = 6000;
export const NEURON_MIN = 0.25;
export const NEURON_MAX = 2.5;

type Ratings = Partial<Record<string, number>>;

export interface ExampleLike {
  label: string;
  status: string;
  factors: unknown;
}

/**
 * One multiplier per factor. 1 leaves a factor as the project set it. A
 * factor the "want" examples rate high pushes it up; one the "avoid" examples
 * rate high pushes it down. Halfway (0.5) is "no opinion".
 */
export function learnedNeurons(examples: ExampleLike[]): Record<string, number> {
  const rated = examples.filter((e) => e.status === 'ready' && e.factors && typeof e.factors === 'object');
  const mean = (label: string, f: string) => {
    const xs = rated
      .filter((e) => e.label === label)
      .map((e) => (e.factors as Ratings)[f])
      .filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };
  const out: Record<string, number> = {};
  for (const f of STREAM_SCORE_FACTORS) out[f] = 1;
  for (const f of FACTORS) {
    const want = mean('want', f);
    const avoid = mean('avoid', f);
    let m = 1;
    if (want !== null) m += 1.6 * (want - 0.5);
    if (avoid !== null) m -= 1.2 * (avoid - 0.5);
    out[f] = round(clamp(m, NEURON_MIN, NEURON_MAX), 2);
  }
  return out;
}

/** The neurons in use: the learned ones, with the owner's hand-set values on top. */
export function neuronsOf(profile: { overrides: unknown; examples: ExampleLike[] }): {
  values: Record<string, number>;
  learned: Record<string, number>;
  overridden: string[];
} {
  const learned = learnedNeurons(profile.examples);
  const overrides = fromJsonOr<Record<string, number>>(profile.overrides, {});
  const values = { ...learned };
  const overridden: string[] = [];
  for (const [f, v] of Object.entries(overrides)) {
    if (NEURON_FACTORS.includes(f) && Number.isFinite(v)) {
      values[f] = round(clamp(v, NEURON_MIN, NEURON_MAX), 2);
      overridden.push(f);
    }
  }
  return { values, learned, overridden };
}

/** A project's options with the preset's neurons applied to its score weights. */
export function applyNeurons(options: ProcessingOptions, neurons: Record<string, number>): ProcessingOptions {
  const weights = { ...options.weights } as Record<string, number>;
  const streamNeurons: Record<string, number> = {};
  for (const [f, m] of Object.entries(neurons)) {
    if (typeof weights[f] === 'number') weights[f] = round(weights[f] * m, 4);
    else if ((STREAM_SCORE_FACTORS as readonly string[]).includes(f)) streamNeurons[f] = m;
  }
  return { ...options, weights: weights as ProcessingOptions['weights'], streamNeurons };
}

export interface PresetForJudge {
  name: string;
  summary: string | null;
  examples: ClipExamples;
  neurons: Record<string, number>;
}

/** Load a preset for a pipeline run, or null when it is gone or empty. */
export async function presetForRun(profileId: string | null | undefined, userId: string): Promise<PresetForJudge | null> {
  if (!profileId) return null;
  const profile = await prisma.learningProfile.findFirst({
    where: { id: profileId, userId },
    include: { examples: { orderBy: { createdAt: 'desc' } } },
  });
  if (!profile) return null;
  const pick = (label: string) =>
    profile.examples
      .filter((e) => e.label === label && e.text && e.text.length >= 40)
      .slice(0, 4)
      .map((e) => ({ title: e.title, excerpt: e.text!.slice(0, 600) }));
  return {
    name: profile.name,
    summary: profile.summary,
    examples: { kept: pick('want'), rejected: pick('avoid') },
    neurons: neuronsOf(profile).values,
  };
}

/** A preset's generation parameters, or none when it is gone (or not set). */
export async function presetParamsFor(profileId: string | null | undefined, userId: string): Promise<PresetParams> {
  if (!profileId) return {};
  const profile = await prisma.learningProfile.findFirst({ where: { id: profileId, userId }, select: { params: true } });
  return readPresetParams(profile?.params);
}

// --- Analysis ---------------------------------------------------------------

let queue: Promise<void> = Promise.resolve();

/** Analyse an example after whatever is already being analysed. */
export function enqueueExample(id: string): void {
  queue = queue.then(() => analyzeExample(id)).catch((err) => console.warn('[learning]', (err as Error).message));
}

/** At start: examples a restart left pending or half-done. */
export async function resumeLearning(): Promise<void> {
  const left = await prisma.learningExample.findMany({
    where: { status: { in: ['pending', 'analyzing'] } },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  for (const e of left) enqueueExample(e.id);
}

async function transcribeLink(url: string): Promise<{ title: string | null; text: string }> {
  const meta = await fetchRemoteMetadata(url).catch(() => null);
  const title = typeof meta?.title === 'string' ? meta.title : null;
  const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-learn-'));
  try {
    await runYtDlp(url, ['-f', 'bestaudio/best', '-o', path.join(dir, 'source.%(ext)s')], { timeoutMs: 30 * 60 * 1000, cwd: dir });
    const file = (await readdir(dir)).find((f) => f.startsWith('source.') && !f.endsWith('.part'));
    if (!file) throw new Error('Nothing was downloaded from that link.');
    const duration = typeof meta?.duration === 'number' ? Math.min(meta.duration, LISTEN_SEC) : LISTEN_SEC;
    return { title, text: await listen(path.join(dir, file), duration, dir) };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** An uploaded video: the same listening, from storage. */
async function transcribeFile(fileKey: string): Promise<string> {
  const local = await getStorage().toLocalPath(fileKey);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-learn-'));
  try {
    return await listen(local.path, LISTEN_SEC, dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    await local.cleanup().catch(() => {});
  }
}

/** The first LISTEN_SEC of a media file, transcribed. */
async function listen(media: string, durationSec: number, dir: string): Promise<string> {
  const wav = path.join(dir, 'audio.wav');
  await runCommand(
    env.FFMPEG_PATH,
    ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-i', media, '-t', String(LISTEN_SEC), '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav],
    { timeoutMs: 10 * 60 * 1000 },
  );
  const { provider } = resolveTranscriptionProvider();
  if (provider.id === 'demo') throw new Error('No transcription is configured, so the video cannot be listened to.');
  // As before a pipeline's whisper: a warm model would hold the card.
  if (resolveAIProvider().provider.id === 'ollama') await unloadOllamaModel();
  const result = await provider.transcribe({ audioPath: wav, language: 'auto', durationSec });
  return result.fullText.slice(0, TEXT_CHARS);
}

const RATE_SYSTEM = [
  'You rate an example of the kind of short video clip a creator wants, or wants to avoid.',
  'Rate how strongly the example shows each factor, from 0 (not at all) to 1 (as much as possible).',
  'Factors: ' + FACTORS.map((f) => `${f} (${SCORE_FACTOR_LABELS[f]})`).join(', ') + '.',
  'Answer with JSON only: {"title": short title in the example\'s language, "factors": {factor: number}}.',
].join('\n');

const RATE_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    factors: { type: 'object', properties: Object.fromEntries(FACTORS.map((f) => [f, { type: 'number' }])), required: FACTORS },
  },
  required: ['title', 'factors'],
};

export function parseRatings(raw: string): { title: string | null; factors: Record<string, number> } | null {
  const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
  try {
    const parsed = JSON.parse(json) as { title?: unknown; factors?: Record<string, unknown> };
    const factors: Record<string, number> = {};
    for (const f of FACTORS) {
      const v = Number(parsed.factors?.[f]);
      if (Number.isFinite(v)) factors[f] = round(clamp(v > 1 ? v / 10 : v, 0, 1), 3);
    }
    if (Object.keys(factors).length < FACTORS.length / 2) return null;
    return { title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim().slice(0, 120) : null, factors };
  } catch {
    return null;
  }
}

/** How long an example waits for videos and renders to finish before going ahead anyway. */
const IDLE_WAIT_MS = 6 * 60 * 60 * 1000;

/**
 * Wait until no video is being processed or rendered. Learning listens to
 * audio with the same whisper and asks the same model, on the same graphics
 * card: running next to a long live makes both slower, or pushes one to the
 * CPU. Examples are not urgent; a video is.
 */
export async function waitForIdleWorker(
  busy: () => Promise<boolean> = async () =>
    (await prisma.job.count({ where: { status: JobStatus.RUNNING } })) + (await prisma.renderJob.count({ where: { status: JobStatus.RUNNING } })) > 0,
  { pollMs = 15_000, maxMs = IDLE_WAIT_MS } = {},
): Promise<void> {
  const until = Date.now() + maxMs;
  while (Date.now() < until && (await busy().catch(() => false))) {
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

async function analyzeExample(id: string): Promise<void> {
  const example = await prisma.learningExample.findUnique({ where: { id } });
  if (!example || example.status === 'ready' || example.status === 'uploading') return;
  if (example.type !== 'text') await waitForIdleWorker();
  await prisma.learningExample.update({ where: { id }, data: { status: 'analyzing', error: null } });
  try {
    let { title, text } = example;
    if (example.type === 'url' && example.sourceUrl && !text) {
      const heard = await transcribeLink(example.sourceUrl);
      title ??= heard.title;
      text = heard.text;
    }
    if (example.type === 'file' && example.fileKey && !text) text = await transcribeFile(example.fileKey);
    if (!text?.trim()) throw new Error('There was no speech or text to learn from.');

    // The transcript is the expensive part and is kept whatever the AI does:
    // without a rating the example still guides the judge as text, and
    // "try again" rates it later without listening again.
    let factors: Record<string, number> | null = null;
    let note: string | null = 'Kept as text: no AI was available to rate it.';
    const { provider } = resolveAIProvider();
    if (provider.id !== 'heuristic') {
      try {
        const raw = await provider.completeJson({
          system: RATE_SYSTEM,
          user: `${example.label === 'avoid' ? 'An example to AVOID' : 'An example the creator WANTS'}${title ? ` ("${title}")` : ''}:\n\n${text.slice(0, 4000)}`,
          schema: RATE_SCHEMA,
          maxTokens: 600,
          temperature: 0.1,
        });
        const parsed = parseRatings(raw);
        if (parsed) {
          factors = parsed.factors;
          title ??= parsed.title;
          note = null;
        } else {
          note = 'Kept as text: the AI answered without usable ratings. Try again to rate it.';
        }
      } catch (err) {
        note = `Kept as text: the AI could not rate it (${(err as Error).message.slice(0, 200)}). Try again to rate it.`;
      }
    }
    await prisma.learningExample.update({
      where: { id },
      data: { status: 'ready', title, text, factors: factors ? toJson(factors) : undefined, error: note },
    });
    await summarize(example.profileId);
  } catch (err) {
    await prisma.learningExample.update({ where: { id }, data: { status: 'failed', error: (err as Error).message.slice(0, 500) } });
  }
}

/** Re-write the preset's summary from all its examples. Best-effort. */
async function summarize(profileId: string): Promise<void> {
  const { provider } = resolveAIProvider();
  if (provider.id === 'heuristic') return;
  const profile = await prisma.learningProfile.findUnique({
    where: { id: profileId },
    include: { examples: { where: { status: 'ready' }, orderBy: { createdAt: 'desc' }, take: 12 } },
  });
  if (!profile?.examples.length) return;
  const lines = profile.examples.map(
    (e) => `- ${e.label === 'avoid' ? 'AVOID' : 'WANT'}${e.title ? ` "${e.title}"` : ''}: ${(e.text ?? '').replace(/\s+/g, ' ').slice(0, 400)}`,
  );
  try {
    const raw = await provider.completeJson({
      system:
        'You describe, in 2 or 3 sentences, what kind of clips a creator wants, from examples they want and examples they want to avoid. Write in the language of the examples. Answer with JSON only: {"summary": string}.',
      user: `Preset "${profile.name}" (${profile.kind}):\n${lines.join('\n')}`,
      schema: { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'] },
      maxTokens: 400,
      temperature: 0.3,
    });
    const summary = (JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { summary?: string }).summary?.trim();
    if (summary) await prisma.learningProfile.update({ where: { id: profileId }, data: { summary: summary.slice(0, 1000) } });
  } catch {
    // The summary is a nicety; the neurons and examples already work without it.
  }
}
