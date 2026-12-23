/** The design (layers, b-roll, effects, sounds, speed): its rules, and the export against the single-frame preview. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { runCommand } from '@/video/process';
import { extractFrame, hasFfmpeg, probeMedia } from '@/video/ffmpeg';
import { renderClip, renderFrames } from '@/video/render';
import { getPresetConfig } from '@/lib/captions/presets';
import { designSchema, resolveDesign, shiftDesign } from '@/lib/design/schema';
import { layerMotion, poseAt } from '@/lib/design/motion';
import { lookColorMatrix, resolveLook } from '@/lib/design/look';
import { layoutText, measureText, parseMarked, resolveTextStyle, textArt, TEXT_PRESETS } from '@/lib/design/text';
import { svgProblem } from '@/lib/design/art';
import { buildScene } from '@/lib/design/scene';
import { clipDesign, TITLE_ID, titleLayer } from '@/lib/design/title';
import { mergeEditorState } from '@/lib/editor-state';
import { headlineOverlay } from '@/lib/overlay-text';
import type { RenderSpec } from '@/types';

const design = (raw: object) => designSchema.parse(raw);

describe('text art', () => {
  it('reads *marks* across words and leaves a stray asterisk alone', () => {
    expect(parseMarked('o *Neymar Jr* errou')).toEqual([
      { text: 'o', mark: false },
      { text: 'Neymar', mark: true },
      { text: 'Jr', mark: true },
      { text: 'errou', mark: false },
    ]);
    expect(parseMarked('5* estrelas').every((w) => !w.mark)).toBe(true);
  });

  it('never draws a line wider than asked, in any preset', () => {
    for (const p of TEXT_PRESETS) {
      const style = resolveTextStyle(p.key);
      const { lines, size } = layoutText('Inconstitucionalissimamente o jogador estragou tudo ontem à noite', style, 700, 3);
      expect(lines.length).toBeLessThanOrEqual(3);
      for (const l of lines) expect(l.width).toBeLessThanOrEqual(700.5);
      expect(size).toBeLessThanOrEqual(style.size);
    }
  });

  it('escapes what is typed', () => {
    const art = textArt('a <b> & "c"', resolveTextStyle('cartao'), { maxWidth: 900 })!;
    expect(art.svg).toContain('&lt;b&gt; &amp; &quot;c&quot;');
  });

  it('measures accents as wide as the letter', () => {
    const s = resolveTextStyle('placa');
    expect(measureText('AÇÃO', s)).toBeCloseTo(measureText('ACAO', s), 0);
  });
});

describe('the design', () => {
  it('drops a broken item, not the whole design', () => {
    const d = resolveDesign({ layers: [{ id: 'a', kind: 'text', text: 'oi' }, { id: 'b', kind: 'nope' }], speed: 9 });
    expect(d.layers.map((l) => l.id)).toEqual(['a']);
    expect(d.speed).toBe(1);
  });

  it('stays on its moments when the clip is trimmed', () => {
    const d = design({ layers: [{ id: 'all', kind: 'text', text: 'x' }, { id: 'at', kind: 'text', text: 'x', start: 5, end: 7 }, { id: 'gone', kind: 'text', text: 'x', start: 1, end: 2 }] });
    const s = shiftDesign(d, 3, 10);
    expect(s.layers.map((l) => [l.id, l.start, l.end])).toEqual([['all', 0, null], ['at', 2, 4]]);
    const merged = mergeEditorState({ design: d }, undefined, { oldStart: 10, newStart: 13, newEnd: 23 });
    expect(merged.design!.layers).toHaveLength(2);
  });

  it('turns the old yellow bar into the new title, once', () => {
    const old = headlineOverlay('Neymar estragou tudo', '9:16', 30)!;
    const r = clipDesign({ overlays: [old] }, '9:16');
    expect(r.overlays).toEqual([]);
    expect(r.design.layers[0]).toMatchObject({ id: TITLE_ID, kind: 'text', preset: 'placa', end: null });
    expect(clipDesign({ overlays: [{ ...old, color: '#FFFFFF' }] }, '9:16').overlays).toHaveLength(1);
    expect(clipDesign({ overlays: [old], design: design({ layers: [titleLayer('Novo', '9:16')!] }) }, '9:16').design.layers).toHaveLength(1);
  });

  it('refuses SVG that runs or loads something', () => {
    expect(svgProblem('<svg viewBox="0 0 10 10"><circle r="5"/></svg>')).toBeNull();
    expect(svgProblem('<svg viewBox="0 0 10 10"><script>1</script></svg>')).toMatch(/Scripts/);
    expect(svgProblem('<svg viewBox="0 0 10 10"><image href="file:///etc/passwd"/></svg>')).toMatch(/outside/);
    expect(svgProblem('<svg><circle r="5"/></svg>')).toMatch(/viewBox/);
  });

  it('places b-roll one after the other, across cuts, and no longer than its film', () => {
    const film = { kind: 'video' as const, width: 1920, height: 1080, durationSec: 4, hasAudio: true };
    const scene = buildScene({
      design: design({ broll: [{ id: '1', mediaId: 'm' }, { id: '2', mediaId: 'm', start: 5, end: 20, from: 1 }] }),
      aspectRatio: '9:16',
      layout: { kind: 'react', share: 0.43, position: 'top' },
      duration: 20,
      removed: [{ start: 2, end: 4 }],
      media: { m: film },
    });
    expect(scene.broll.map((p) => [p.a, p.b])).toEqual([[0, 3], [3, 6]]);
    expect(scene.broll[0]!.rect).toEqual({ x: 0, y: 826, w: 1080, h: 1094 });
  });

  it('ends an entrance at rest and starts it hidden', () => {
    const m = layerMotion({ x: 0.5, y: 0.5, in: { type: 'pop', sec: 0.4 }, out: { type: 'slide-up', sec: 0.4 }, motion: [] }, 5);
    expect(poseAt(m, 0, 5)).toMatchObject({ opacity: 0, scale: 0.55 });
    expect(poseAt(m, 2, 5)).toEqual({ x: 0.5, y: 0.5, scale: 1, opacity: 1 });
    expect(poseAt(m, 5, 5).opacity).toBe(0);
  });

  it('has a neutral look that changes nothing', () => {
    expect(resolveLook({ brightness: 1 })).toBeNull();
    expect(lookColorMatrix({ brightness: 1, contrast: 1, saturation: 1, warmth: 0, sharpen: 0, vignette: 0 })).toBe('1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0');
  });
});

describe.runIf(await hasFfmpeg())('drawing it', () => {
  let dir: string;
  const p = (f: string) => path.join(dir, f);
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-design-'));
    const make = (args: string[]) => runCommand('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { timeoutMs: 60_000 });
    await Promise.all([
      make(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=8', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=8', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', p('src.mp4')]),
      make(['-f', 'lavfi', '-i', 'mandelbrot=s=960x540:r=30', '-f', 'lavfi', '-i', 'sine=frequency=900:duration=6', '-t', '6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', p('film.mp4')]),
      make(['-f', 'lavfi', '-i', 'color=c=0x2288dd:s=600x400', '-frames:v', '1', p('pic.png')]),
    ]);
  }, 60_000);
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const spec = (over: Partial<RenderSpec>): RenderSpec => ({
    clipId: 'c', sourceKey: 'k', start: 1, end: 7, aspectRatio: '9:16', reframe: null,
    captions: [{ start: 0.2, end: 5.8, text: 'legenda de teste' }] as RenderSpec['captions'],
    captionStyle: getPresetConfig('viral'), overlays: [], watermark: null, zoom: 1, audio: { normalize: false },
    sourceWidth: 1280, sourceHeight: 720, fps: 30,
    media: {
      film: { key: '', kind: 'video', width: 960, height: 540, durationSec: 6, hasAudio: true },
      pic: { key: '', kind: 'image', width: 600, height: 400, durationSec: 0, hasAudio: false },
    },
    ...over,
  });

  it('exports what the single-frame preview shows', async () => {
    const s = spec({
      layout: { kind: 'react', share: 0.43, position: 'top' },
      pauses: { enabled: true, minPauseSec: 0.5, ranges: [{ start: 3, end: 4 }] },
      autoZoom: { keyframes: [{ t: 0, z: 1 }, { t: 3, z: 1.3 }] },
      design: design({
        speed: 1.25,
        look: { contrast: 1.1, saturation: 1.3 },
        brollLook: { saturation: 0.6, warmth: 0.4, vignette: 0.5 },
        broll: [{ id: 'b1', mediaId: 'film', end: 2.5, zoom: 1, zoomTo: 1.3, volume: 0.4 }, { id: 'b2', mediaId: 'pic', start: 4, end: 5, fade: 0.3 }],
        layers: [
          titleLayer('*Neymar* estragou sua imagem por essas escolhas', '9:16')!,
          { id: 'im', kind: 'image', mediaId: 'pic', x: 0.25, y: 0.2, w: 0.3, radius: 40, borderColor: '#FFFFFF', borderWidth: 8, rotate: -8, in: { type: 'pop', sec: 0.5 }, start: 0.5, end: 5 },
          { id: 'vd', kind: 'video', mediaId: 'film', x: 0.75, y: 0.15, w: 0.35, speed: 2, volume: 0.5, start: 1, end: 3, motion: [{ t: 0, scale: 1 }, { t: 1, scale: 1.3, y: 0.25 }] },
          { id: 'ar', kind: 'shape', shape: 'arrow', x: 0.5, y: 0.65, w: 0.3, h: 0.05, rotate: 30, in: { type: 'slide-left', sec: 0.5 }, start: 0.2 },
          { id: 'sv', kind: 'svg', svg: '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#0f0"/></svg>', w: 0.1, x: 0.9, y: 0.9, opacity: 0.5 },
        ],
        effects: [{ id: 'e1', type: 'flash', start: 2.4, end: 3 }, { id: 'e2', type: 'shake', start: 4.4, end: 5 }, { id: 'e3', type: 'bw', start: 0, end: 0.4, strength: 1 }],
        sounds: [{ id: 's1', sfx: 'boom', start: 1 }, { id: 's2', sfx: 'crowd', loop: true, volume: 0.3, duck: true }, { id: 's3', mediaId: 'film', start: 2, duration: 1, fadeIn: 0.2, fadeOut: 0.2 }],
        voice: { volume: 0.8, mutes: [{ start: 1, end: 1.5 }] },
        progress: {},
      }),
    });
    const files = { inputPath: p('src.mp4'), mediaPaths: { film: p('film.mp4'), pic: p('pic.png') } };
    const times = [0.2, 1, 1.9, 2.5, 3.5];
    const [, frames] = await Promise.all([renderClip({ ...files, outputPath: p('out.mp4'), spec: s, preset: 'ultrafast' }), renderFrames({ ...files, spec: s, times, width: 270 })]);

    const probe = await probeMedia(p('out.mp4'));
    expect(probe.durationSec).toBeCloseTo(5 / 1.25, 1);
    expect([probe.width, probe.height]).toEqual([1080, 1920]);
    for (const [i, f] of frames.entries()) {
      await extractFrame(p('out.mp4'), p(`o${i}.jpg`), f.timeSec + 0.01, { width: 270 });
      const raw = async (input: string | Buffer) => sharp(input).resize(135, 240, { fit: 'fill' }).removeAlpha().raw().toBuffer();
      const [a, b] = await Promise.all([raw(p(`o${i}.jpg`)), raw(f.image)]);
      let diff = 0;
      for (let k = 0; k < a.length; k++) diff += Math.abs(a[k]! - b[k]!);
      if (process.env.KEEP_FRAMES) await writeFile(path.join(process.env.KEEP_FRAMES, `f${i}.jpg`), await sharp({ create: { width: 540, height: 480, channels: 3, background: '#000' } }).composite([{ input: await sharp(p(`o${i}.jpg`)).resize(270, 480).toBuffer(), left: 0, top: 0 }, { input: await sharp(f.image).resize(270, 480).toBuffer(), left: 270, top: 0 }]).jpeg().toBuffer());
      expect(diff / a.length, `frame at ${f.timeSec}`).toBeLessThan(6);
    }
  }, 90_000);

  it('keeps the whole picture when a silent source gets one short sound', async () => {
    await runCommand('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', p('src.mp4'), '-an', '-c:v', 'copy', p('mute.mp4')], { timeoutMs: 30_000 });
    await renderClip({ inputPath: p('mute.mp4'), outputPath: p('mute-out.mp4'), spec: spec({ start: 0, end: 4, captions: [], design: design({ sounds: [{ id: 's', sfx: 'pop', start: 1 }] }) }), preset: 'ultrafast' });
    expect((await probeMedia(p('mute-out.mp4'))).durationSec).toBeCloseTo(4, 1);
  }, 60_000);
});
