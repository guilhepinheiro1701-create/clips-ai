#!/usr/bin/env node
/**
 * Makes the sound effects the render lays under a clip (public/sfx/), from
 * maths alone, so they belong to this project: no samples, no licence.
 *
 *   node scripts/make-sfx.mjs
 *
 * - whoosh.wav: filtered noise that swells to a peak at WHOOSH_PEAK seconds
 *   and falls away, for an auto-zoom punch-in (src/lib/sfx.ts lines the
 *   peak up with the middle of the zoom's ramp).
 * - pop.wav: a short, falling blip for a highlighted caption word.
 *
 * If you change a shape, update SFX_PEAK in src/lib/sfx.ts to match.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'sfx');
mkdirSync(out, { recursive: true });
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';

const WHOOSH_PEAK = 0.32;
const sounds = {
  // Noise under an envelope: a slow rise to the peak, then a quick fall. The
  // band-pass keeps the air of it and drops the hiss and the rumble.
  'whoosh.wav': [
    '-f', 'lavfi', '-i',
    `aevalsrc='(random(0)*2-1)*if(lt(t,${WHOOSH_PEAK}),pow(t/${WHOOSH_PEAK},2),exp(-(t-${WHOOSH_PEAK})*11))':s=48000:d=0.7`,
    '-af', 'highpass=f=350,lowpass=f=4200,lowpass=f=4200,volume=1.6,alimiter=limit=0.9',
  ],
  // A sine that falls from ~2.4 kHz to 600 Hz in a few milliseconds, dying out fast.
  'pop.wav': [
    '-f', 'lavfi', '-i',
    "aevalsrc='sin(2*PI*(600*t+1800*(1-exp(-t*45))/45))*exp(-t*38)*min(1,t*400)':s=48000:d=0.16",
    '-af', 'volume=0.8',
  ],
};

for (const [name, args] of Object.entries(sounds)) {
  const res = spawnSync(ffmpeg, ['-v', 'error', '-y', ...args, '-ac', '1', '-c:a', 'pcm_s16le', path.join(out, name)], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`${name}: ${res.stderr}`);
  console.log(`[sfx] ${path.join('public', 'sfx', name)}`);
}
