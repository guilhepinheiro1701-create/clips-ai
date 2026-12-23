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
  // --- Laid by hand, or by an AI (src/lib/design). ---
  // A sine falling from 110 to 38 Hz with a thump of noise on top.
  'boom.wav': [
    '-f', 'lavfi', '-i',
    "aevalsrc='(sin(2*PI*(38*t+72*(1-exp(-t*9))/9))*exp(-t*2.6)+0.5*(random(0)*2-1)*exp(-t*38))*min(1,t*300)':s=48000:d=1.6",
    '-af', 'lowpass=f=1800,volume=1.4,alimiter=limit=0.95',
  ],
  // Noise and a tone climbing together, cut at the top.
  'riser.wav': [
    '-f', 'lavfi', '-i',
    "aevalsrc='(0.5*(random(0)*2-1)+0.35*sin(2*PI*(180*t+170*t*t)))*pow(t/2,2.2)*min(1,(2-t)*60)':s=48000:d=2",
    '-af', 'highpass=f=250,lowpass=f=7000,volume=1.3,alimiter=limit=0.9',
  ],
  'click.wav': [
    '-f', 'lavfi', '-i', "aevalsrc='(random(0)*2-1)*exp(-t*420)+0.6*sin(2*PI*2100*t)*exp(-t*260)':s=48000:d=0.05",
    '-af', 'volume=0.8',
  ],
  // Two partials of a small bell.
  'ding.wav': [
    '-f', 'lavfi', '-i',
    "aevalsrc='(0.6*sin(2*PI*1568*t)+0.3*sin(2*PI*3136*t)*exp(-t*3)+0.15*sin(2*PI*4704*t)*exp(-t*6))*exp(-t*3.4)*min(1,t*800)':s=48000:d=1.2",
    '-af', 'volume=0.85',
  ],
  // The shutter's two clacks.
  'camera.wav': [
    '-f', 'lavfi', '-i',
    "aevalsrc='(random(0)*2-1)*(exp(-t*110)+0.8*gte(t,0.09)*exp(-(t-0.09)*90))':s=48000:d=0.25",
    '-af', 'highpass=f=900,lowpass=f=9000,volume=0.9',
  ],
  // A square wave gated into stutters.
  'glitch.wav': [
    '-f', 'lavfi', '-i',
    "aevalsrc='0.5*sgn(sin(2*PI*(140+900*mod(floor(t*31)*7,5)/5)*t))*gt(mod(floor(t*47)*13,7),2)*min(1,(0.4-t)*50)':s=48000:d=0.4",
    '-af', 'lowpass=f=6000,volume=0.6',
  ],
  // Low detuned tones that swell and fade.
  'suspense.wav': [
    '-f', 'lavfi', '-i',
    "aevalsrc='(0.5*sin(2*PI*55*t)+0.35*sin(2*PI*58.3*t)+0.25*sin(2*PI*110.6*t)+0.12*sin(2*PI*82.4*t))*min(1,t/0.8)*min(1,(4-t)/1.2)':s=48000:d=4",
    '-af', 'volume=0.9',
  ],
  // Whole cycles, so it loops without a click.
  'beep.wav': ['-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*1000*t)':s=48000:d=1", '-af', 'volume=0.8'],
  'wrong.wav': [
    '-f', 'lavfi', '-i',
    "aevalsrc='0.45*sgn(sin(2*PI*155*t))*(lt(t,0.28)+gte(t,0.34))*min(1,(0.7-t)*40)':s=48000:d=0.7",
    '-af', 'lowpass=f=2200,volume=0.8',
  ],
  // Band-passed noise breathing slowly, whole periods so it loops.
  'crowd.wav': [
    '-f', 'lavfi', '-i',
    "aevalsrc='(random(0)*2-1)*(0.72+0.2*sin(2*PI*t/4)+0.08*sin(2*PI*t))':s=48000:d=8",
    '-af', 'highpass=f=260,lowpass=f=1500,lowpass=f=1900,volume=1.6',
  ],
};

for (const [name, args] of Object.entries(sounds)) {
  const res = spawnSync(ffmpeg, ['-v', 'error', '-y', ...args, '-ac', '1', '-c:a', 'pcm_s16le', path.join(out, name)], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`${name}: ${res.stderr}`);
  console.log(`[sfx] ${path.join('public', 'sfx', name)}`);
}
