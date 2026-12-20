/**
 * Loudness over time.
 *
 * The pipeline already knows where speech is (silencedetect gives ranges) but
 * not how *strong* it is moment to moment. That curve is what emphasis is made
 * of: the line someone leans into, the moment a game goes loud. Auto-zoom and
 * action detection both read it.
 *
 * Audio is pulled out of ffmpeg as raw 16-bit mono PCM and reduced to an RMS
 * envelope here — the same trick the saliency detector uses for video frames.
 * No decoding library, no extra pass over the file.
 */
import { env } from '@/lib/env';
import { runCommandBinary } from './process';

/** Samples per second of envelope. 20 is fine detail without being noisy. */
const ENVELOPE_HZ = 20;
/** Low rate: this is an energy curve, not something anyone listens to. */
const SAMPLE_RATE = 8000;

export interface EnergyEnvelope {
  /** RMS per slot, normalised so the loudest moment in the clip is 1. */
  values: Float32Array;
  /** Slots per second. */
  hz: number;
  startSec: number;
  durationSec: number;
}

export async function sampleAudioEnergy(options: {
  filePath: string;
  start?: number;
  duration?: number;
  signal?: AbortSignal;
}): Promise<EnergyEnvelope> {
  const start = Math.max(0, options.start ?? 0);
  const duration = Math.max(0.1, options.duration ?? 0);

  const args = [
    '-hide_banner', '-nostdin', '-loglevel', 'error',
    '-ss', String(start),
    ...(options.duration ? ['-t', String(duration)] : []),
    '-i', options.filePath,
    // First audio track only; phone files can carry an undecodable second one.
    '-map', '0:a:0',
    '-ac', '1',
    '-ar', String(SAMPLE_RATE),
    '-f', 's16le',
    '-',
  ];

  const { stdout } = await runCommandBinary(env.FFMPEG_PATH, args, {
    signal: options.signal,
    timeoutMs: 20 * 60 * 1000,
    // 8 kHz mono s16 is 16 KB/s: an hour is 57 MB.
    maxStdoutBytes: 256 * 1024 * 1024,
  });

  return envelopeFromPcm(stdout, SAMPLE_RATE, start);
}

/** Split PCM into slots and take the RMS of each. Exported for testing. */
export function envelopeFromPcm(pcm: Buffer, sampleRate: number, startSec = 0): EnergyEnvelope {
  const samplesPerSlot = Math.max(1, Math.round(sampleRate / ENVELOPE_HZ));
  const totalSamples = Math.floor(pcm.length / 2);
  const slots = Math.floor(totalSamples / samplesPerSlot);
  const values = new Float32Array(Math.max(0, slots));

  let peak = 0;
  for (let slot = 0; slot < slots; slot++) {
    let sum = 0;
    const base = slot * samplesPerSlot;
    for (let i = 0; i < samplesPerSlot; i++) {
      const sample = pcm.readInt16LE((base + i) * 2) / 32768;
      sum += sample * sample;
    }
    const rms = Math.sqrt(sum / samplesPerSlot);
    values[slot] = rms;
    if (rms > peak) peak = rms;
  }

  // Normalised against this clip's own peak: a quietly recorded podcast should
  // get the same treatment as a loud one, and absolute dB would not give it.
  if (peak > 0) {
    for (let i = 0; i < values.length; i++) values[i] /= peak;
  }

  return {
    values,
    hz: ENVELOPE_HZ,
    startSec,
    durationSec: slots / ENVELOPE_HZ,
  };
}

/** Energy at a time, in seconds from the start of the source. */
export function energyAt(envelope: EnergyEnvelope, t: number): number {
  const slot = Math.round((t - envelope.startSec) * envelope.hz);
  if (slot < 0 || slot >= envelope.values.length) return 0;
  return envelope.values[slot];
}

/**
 * Smooth the envelope so single loud frames do not read as emphasis.
 *
 * A door slam is one slot; a raised voice is a second or more. The window is
 * the difference between the two.
 */
export function smoothEnvelope(envelope: EnergyEnvelope, windowSec = 0.5): EnergyEnvelope {
  const radius = Math.max(1, Math.round((windowSec * envelope.hz) / 2));
  const out = new Float32Array(envelope.values.length);

  for (let i = 0; i < envelope.values.length; i++) {
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - radius); j <= Math.min(envelope.values.length - 1, i + radius); j++) {
      sum += envelope.values[j];
      count++;
    }
    out[i] = count ? sum / count : 0;
  }

  return { ...envelope, values: out };
}
