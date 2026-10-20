/**
 * Round 9: music under a clip, ducked where the words are — the same curve
 * in the editor (JS) and in the export (an ffmpeg expression).
 */
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import {
  duckAmount,
  musicGain,
  musicGainExpression,
  musicSpeechRanges,
  resolveMusic,
  speechRanges,
} from '@/lib/music';
import { resolveAudioSettings } from '@/lib/audio-settings';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const hasFfmpeg = spawnSync(FFMPEG, ['-version']).status === 0;

const music = { volume: 0.2, duck: true, duckLevel: 0.25 };

describe('music ducking', () => {
  it('merges words into stretches of speech and dips over them', () => {
    const ranges = speechRanges([
      { s: 1, e: 1.4 },
      { s: 1.5, e: 2 },
      { s: 5, e: 6 },
    ]);
    expect(ranges).toEqual([
      { start: 1, end: 2 },
      { start: 5, end: 6 },
    ]);
    expect(duckAmount(0.5, ranges)).toBe(0);
    expect(duckAmount(0.925, ranges)).toBeCloseTo(0.5, 5); // halfway into the attack
    expect(duckAmount(1.5, ranges)).toBe(1);
    expect(duckAmount(2.2, ranges)).toBeCloseTo(0.5, 5); // halfway through the release
    expect(duckAmount(3.5, ranges)).toBe(0);
    // Faded in at the start and out at the end, ducked to a quarter under speech.
    expect(musicGain(0, music, ranges, 10)).toBe(0);
    expect(musicGain(3.5, music, ranges, 10)).toBeCloseTo(0.2, 6);
    expect(musicGain(1.5, music, ranges, 10)).toBeCloseTo(0.05, 6);
    expect(musicGain(9.25, music, ranges, 10)).toBeCloseTo(0.1, 6);
    expect(musicGain(1.5, { ...music, duck: false }, ranges, 10)).toBeCloseTo(0.2, 6);
  });

  it('follows the cuts: speech inside a removed pause disappears and later speech moves earlier', () => {
    const out = musicSpeechRanges(
      [
        { start: 1, end: 2 },
        { start: 3, end: 3.5 },
        { start: 6, end: 7 },
      ],
      [{ start: 2.5, end: 4 }],
    );
    expect(out).toEqual([
      { start: 1, end: 2 },
      { start: 4.5, end: 5.5 },
    ]);
  });

  it('keeps the expression small on a long clip of talk', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ start: i * 2, end: i * 2 + 1 }));
    expect(musicSpeechRanges(many, []).length).toBeLessThanOrEqual(40);
  });

  it('reads stored settings safely', () => {
    expect(resolveMusic(null)).toBeNull();
    expect(resolveMusic({ trackId: '' })).toBeNull();
    expect(resolveMusic({ trackId: 't1', volume: 3 })).toMatchObject({ trackId: 't1', volume: 1, duck: true, duckLevel: 0.35 });
    expect(resolveAudioSettings({ music: { trackId: 't1' } as never }).music).toMatchObject({ trackId: 't1', volume: 0.15 });
    expect(resolveAudioSettings({}).music).toBeNull();
  });

  it.runIf(hasFfmpeg)('ffmpeg applies the same gain the editor plays', () => {
    const ranges = [{ start: 2, end: 3 }];
    const expr = musicGainExpression(music, ranges, 6);
    // A full-scale square-ish tone through the expression; measure the peak in small windows.
    const at = [0.25, 1, 1.7, 2.5, 3.2, 4.5, 5.5];
    for (const t of at) {
      const r = spawnSync(
        FFMPEG,
        [
          '-hide_banner', '-nostdin', '-f', 'lavfi', '-i', 'aevalsrc=0.9*sgn(sin(2*PI*220*t)):s=48000:d=6',
          '-af', `volume=eval=frame:volume='${expr}',atrim=start=${t - 0.01}:end=${t + 0.01},astats=metadata=0:reset=0`,
          '-f', 'null', '-',
        ],
        { encoding: 'utf8' },
      );
      const peak = Number(/Peak level dB: (-?[\d.]+|-inf)/.exec(r.stderr)?.[1] ?? NaN);
      const measured = Math.pow(10, peak / 20) / 0.9;
      expect(measured).toBeCloseTo(musicGain(t, music, ranges, 6), 2);
    }
  });
});

describe('montage', () => {
  it('joins with crossfades that start where the joined-so-far video ends', async () => {
    const { montageFilter, montageDuration, MONTAGE_FADE_SEC } = await import('@/video/montage');
    const inputs = [
      { path: 'a', durationSec: 10, hasAudio: true },
      { path: 'b', durationSec: 8, hasAudio: false },
      { path: 'c', durationSec: 12, hasAudio: true },
    ];
    const f = montageFilter(inputs, { width: 1080, height: 1920, fps: 30, transition: 'fade' });
    expect(f).toContain(`[v0][v1]xfade=transition=fade:duration=${MONTAGE_FADE_SEC}:offset=9.6[vx1]`);
    expect(f).toContain(`[vx1][v2]xfade=transition=fade:duration=${MONTAGE_FADE_SEC}:offset=17.2[vout]`);
    expect(f).toContain('aevalsrc=0:c=stereo:s=48000:d=8'); // the silent clip still has sound
    expect(f).toContain('[ax1][a2]acrossfade');
    expect(montageDuration(inputs, 'fade')).toBeCloseTo(29.2, 6);
    expect(montageFilter(inputs, { width: 1080, height: 1920, fps: 30, transition: 'cut' })).toContain('[v0][a0][v1][a1][v2][a2]concat=n=3:v=1:a=1[vout][aout]');
    expect(montageDuration(inputs, 'cut')).toBe(30);
  });

  it.runIf(hasFfmpeg)('renders a real montage of the expected length', async () => {
    const { mkdtempSync } = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { buildMontage } = await import('@/video/montage');
    const { probeMedia } = await import('@/video/ffmpeg');
    const dir = mkdtempSync(path.join(os.tmpdir(), 'montage-test-'));
    const make = (name: string, color: string, d: number, audio: boolean) => {
      const out = path.join(dir, name);
      const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=360x640:r=30:d=${d}`];
      if (audio) args.push('-f', 'lavfi', '-i', `sine=f=440:d=${d}`);
      args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', ...(audio ? ['-c:a', 'aac'] : []), '-shortest', out);
      spawnSync(FFMPEG, args);
      return out;
    };
    const paths = [make('a.mp4', 'red', 2, true), make('b.mp4', 'blue', 2, false), make('c.mp4', 'green', 2, true)];
    const out = path.join(dir, 'm.mp4');
    const { durationSec } = await buildMontage({ paths, outputPath: out, width: 360, height: 640, transition: 'fade' });
    const probe = await probeMedia(out);
    expect(durationSec).toBeCloseTo(5.2, 3);
    expect(probe.durationSec).toBeCloseTo(5.2, 0);
    expect(probe.hasAudio).toBe(true);
    expect(probe.width).toBe(360);
  }, 60_000);
});

describe('timeline XML for Premiere / Resolve', () => {
  it('lays the kept stretches back to back, pointing at the source, at the source rate', async () => {
    const { buildXmeml, fileUrl, xmemlRate } = await import('@/lib/xmeml');
    expect(xmemlRate(29.97)).toMatchObject({ timebase: 30, ntsc: true });
    expect(xmemlRate(30)).toMatchObject({ timebase: 30, ntsc: false });
    expect(xmemlRate(23.976)).toMatchObject({ timebase: 24, ntsc: true });
    expect(fileUrl('C:\\Users\\Gui\\Clip Forge\\storage\\a b.mp4')).toBe('file://localhost/C:/Users/Gui/Clip%20Forge/storage/a%20b.mp4');
    expect(fileUrl('/home/u/v.mp4')).toBe('file://localhost/home/u/v.mp4');
    const xml = buildXmeml({
      name: 'Faltou um pixel & mais',
      sourcePath: 'C:\\clips\\stream.mp4',
      sourceDurationSec: 3600,
      sourceWidth: 1920,
      sourceHeight: 1080,
      sourceFps: 30,
      hasAudio: true,
      start: 100,
      end: 130,
      removed: [{ start: 10, end: 12 }],
      width: 1080,
      height: 1920,
    });
    expect(xml).toContain('<name>Faltou um pixel &amp; mais</name>');
    expect(xml).toContain('<pathurl>file://localhost/C:/clips/stream.mp4</pathurl>');
    // 30 s with 2 s cut: 0-10 s and 12-30 s of the clip, back to back.
    expect(xml).toContain('<start>0</start><end>300</end><in>3000</in><out>3300</out>');
    expect(xml).toContain('<start>300</start><end>840</end><in>3360</in><out>3900</out>');
    expect(xml).toContain('<sequence id="sequence-1"><name>Faltou um pixel &amp; mais</name><duration>840</duration>');
    // Fill a 9:16 frame from 16:9: scaled by height.
    expect(xml).toContain('<value>177.778</value>');
    // The file is described once and referenced after.
    expect(xml.match(/<file id="file-1">/g)).toHaveLength(1);
    expect(xml.match(/<clipitem /g)).toHaveLength(6); // 2 video + 2×2 audio
  });
});

describe('the streamer reacting on the facecam', () => {
  it('ignores a whole-image brightness shift and sees a head move', async () => {
    const { camChange } = await import('@/vod/scan');
    const a = Array.from({ length: 576 }, (_, i) => (i * 37) % 200);
    expect(camChange(a, a.map((v) => v + 40))).toBe(0); // auto-exposure, a lamp
    const moved = [...a.slice(48), ...a.slice(0, 48)]; // the picture shifted two rows
    expect(camChange(a, moved)).toBeGreaterThan(0.1);
  });

  it('turns a spike of cam movement into voice-channel hype, more with a raised voice', async () => {
    const { hypeCurve } = await import('@/vod/moments');
    const n = 1200;
    const base = () => Array.from({ length: n }, (_, i) => 0.02 + 0.005 * Math.sin(i));
    const cam = base();
    for (let i = 600; i < 604; i++) cam[i] = 0.3;
    const loud = Array.from({ length: n }, () => -30);
    const timeline = { binSec: 1, durationSec: n, chat: null, chatters: null, reactions: null, consensus: null, noise: null, excited: null, viewerClips: null, loudness: loud, motion: null, signature: null, cam };
    const quiet = hypeCurve(timeline as never, 0);
    expect(quiet.sources.cam).toBe(true);
    expect(quiet.channels.voice[601]).toBeGreaterThan(0);
    const louder = loud.map((v, i) => (i >= 598 && i < 606 ? -12 : v));
    const shouting = hypeCurve({ ...timeline, loudness: louder } as never, 0);
    expect(shouting.channels.voice[601]).toBeGreaterThan(quiet.channels.voice[601] * 2);
    expect(hypeCurve({ ...timeline, cam: null } as never, 0).sources.cam).toBe(false);
  });

  it.runIf(hasFfmpeg)('measures the cam region only, peaking when the streamer moves', async () => {
    const { mkdtempSync } = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { measureCamMotion } = await import('@/vod/scan');
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cam-test-'));
    const out = path.join(dir, 's.mp4');
    // Busy game everywhere; a cam box at (440,200) 160x120 whose "face" jumps at 10-12 s.
    spawnSync(FFMPEG, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=20',
      '-filter_complex',
      "color=c=0x303030:s=160x120:r=25:d=20,drawbox=x=30:y=40:w=40:h=50:color=white@1:t=fill:enable='not(between(t,9.5,12.5))',drawbox=x=90:y=10:w=40:h=50:color=white@1:t=fill:enable='between(t,9.5,12.5)'[cam];[0:v][cam]overlay=x=440:y=200:shortest=1",
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-keyint_min', '50', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', out,
    ]);
    const { stepSec, values } = await measureCamMotion(out, { x: 440, y: 200, w: 160, h: 120 });
    expect(stepSec).toBe(2);
    const peak = values.indexOf(Math.max(...values));
    expect([5, 7]).toContain(peak); // into the move at 10 s, or out of it at 14 s
    const calm = values.filter((_, i) => i < 4 || i > 8);
    expect(Math.max(...calm)).toBeLessThan(values[peak] / 4);
  }, 60_000);
});

describe('transcribing sections while the rest download', () => {
  const result = (text: string, start: number, end: number, provider = 'local') => ({
    language: 'pt', provider, model: 'm', confidence: 0.8, durationSec: end, fullText: text,
    segments: [{ index: 0, start, end, text, confidence: 0.8, speaker: 'S1', words: [{ w: text, s: start, e: end }] }],
    speakers: [],
  });

  it('lays each section on the joined clock and renumbers the segments', async () => {
    const { joinSectionTranscripts } = await import('@/vod/section-transcripts');
    const joined = joinSectionTranscripts(
      new Map([
        [1, result('depois', 2, 4)],
        [0, result('antes', 1, 3)],
      ]),
      [0, 300],
    )!;
    expect(joined.segments.map((s) => [s.index, s.start, s.end, s.text, s.speaker])).toEqual([
      [0, 1, 3, 'antes', null],
      [1, 302, 304, 'depois', null],
    ]);
    expect(joined.segments[1].words![0]).toMatchObject({ s: 302, e: 304 });
    expect(joined.fullText).toBe('antes depois');
    expect(joinSectionTranscripts(new Map(), [])).toBeNull();
  });

  it.runIf(hasFfmpeg)('transcribes one at a time as sections arrive, and gives up on a fallback', async () => {
    const { mkdtempSync } = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { sectionTranscriber } = await import('@/vod/section-transcripts');
    const dir = mkdtempSync(path.join(os.tmpdir(), 'sec-test-'));
    const file = (n: number) => {
      const out = path.join(dir, `s${n}.mp4`);
      spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=300:d=1', '-c:a', 'aac', out]);
      return out;
    };
    let running = 0;
    let most = 0;
    let before = 0;
    const t = sectionTranscriber({
      before: async () => void before++,
      transcribe: async () => {
        most = Math.max(most, ++running);
        await new Promise((r) => setTimeout(r, 30));
        running--;
        return { result: result('x', 0, 1) as never, fellBack: false };
      },
    });
    t.add(1, file(1));
    t.add(0, file(0));
    const got = await t.finish();
    expect([...got!.keys()]).toEqual([1, 0]);
    expect(most).toBe(1);
    expect(before).toBe(1);

    const bad = sectionTranscriber({ transcribe: async () => ({ result: result('x', 0, 1) as never, fellBack: true }) });
    bad.add(0, file(2));
    expect(await bad.finish()).toBeNull();
  }, 30_000);
});
