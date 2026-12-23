/**
 * Turns the design's SVG art (src/lib/design) into PNG files for ffmpeg,
 * with the fonts the browser preview uses.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Art } from '@/lib/design/text';

let fontsReady = false;

/**
 * Point fontconfig at the bundled fonts. librsvg reads it at the first text it
 * draws, so this has to run before any; the system's own fonts stay, for emoji.
 */
function prepareFonts() {
  if (fontsReady) return;
  fontsReady = true;
  if (process.env.FONTCONFIG_FILE) return;
  const fonts = path.join(process.cwd(), 'public', 'fonts', 'captions');
  if (!existsSync(fonts)) return;
  const dir = path.join(os.tmpdir(), 'clipforge-fontconfig');
  mkdirSync(dir, { recursive: true });
  const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const file = path.join(dir, 'fonts.conf');
  writeFileSync(
    file,
    `<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "fonts.dtd">\n<fontconfig>\n` +
      `<include ignore_missing="yes">/etc/fonts/fonts.conf</include>\n<dir>${xml(fonts)}</dir>\n<cachedir>${xml(path.join(dir, 'cache'))}</cachedir>\n</fontconfig>\n`,
  );
  process.env.FONTCONFIG_FILE = file;
}

export async function loadSharp() {
  prepareFonts();
  return (await import('sharp')).default;
}

/** The art as a PNG file. */
export async function drawArt(art: Art, file: string): Promise<string> {
  const sharp = await loadSharp();
  const png = await sharp(Buffer.from(art.svg), { limitInputPixels: 120_000_000 }).png({ compressionLevel: 3 }).toBuffer();
  await writeFile(file, png);
  return file;
}

/** White rounded rectangle on black: the alpha of a media layer with round corners. */
export async function drawMask(width: number, height: number, radius: number, file: string): Promise<string> {
  const sharp = await loadSharp();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#000"/><rect width="${width}" height="${height}" rx="${Math.min(radius, width / 2, height / 2)}" fill="#fff"/></svg>`;
  await writeFile(file, await sharp(Buffer.from(svg)).removeAlpha().png().toBuffer());
  return file;
}

/** One flat colour, for flashes and the progress bar. */
export async function drawFlat(width: number, height: number, color: string, file: string): Promise<string> {
  const sharp = await loadSharp();
  await writeFile(file, await sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer());
  return file;
}

/** Frames side by side with the second each was taken at, for someone who cannot scrub. */
export async function contactSheet(frames: Array<{ image: Buffer; label: string }>, columns: number): Promise<Buffer> {
  const sharp = await loadSharp();
  const metas = await Promise.all(frames.map((f) => sharp(f.image).metadata()));
  const w = Math.max(...metas.map((m) => m.width ?? 0));
  const h = Math.max(...metas.map((m) => m.height ?? 0));
  const gap = 8;
  const bar = 26;
  const cols = Math.min(columns, frames.length);
  const rows = Math.ceil(frames.length / cols);
  const width = cols * (w + gap) + gap;
  const height = rows * (h + bar + gap) + gap;
  const labels = frames
    .map((f, i) => {
      const x = gap + (i % cols) * (w + gap) + w / 2;
      const y = gap + Math.floor(i / cols) * (h + bar + gap) + 19;
      return `<text x="${x}" y="${y}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="17" fill="#ffffff">${f.label.replace(/[<&>]/g, '')}</text>`;
    })
    .join('');
  return sharp({ create: { width, height, channels: 3, background: '#15151c' } })
    .composite([
      ...frames.map((f, i) => ({ input: f.image, left: gap + (i % cols) * (w + gap), top: gap + bar + Math.floor(i / cols) * (h + bar + gap) })),
      { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${labels}</svg>`), left: 0, top: 0 },
    ])
    .jpeg({ quality: 82 })
    .toBuffer();
}
