#!/usr/bin/env node
/**
 * Writes src/lib/design/font-metrics.json: the advance width of every Latin
 * character in the bundled fonts, so a text layer's boxes are measured the
 * same way in the browser and in the export (src/lib/design/text.ts).
 *
 *   node scripts/make-font-metrics.mjs
 *
 * Run it after adding a font to public/fonts/captions, and add the font to
 * FONTS below and to the @font-face rules in src/app/globals.css.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FONTS = [
  ['Inter', 400, 'Inter-Regular.ttf'],
  ['Inter', 500, 'Inter-Medium.ttf'],
  ['Inter', 600, 'Inter-SemiBold.ttf'],
  ['Inter', 700, 'Inter-Bold.ttf'],
  ['Inter', 800, 'Inter-ExtraBold.ttf'],
  ['Inter', 900, 'Inter-Black.ttf'],
  ['Montserrat', 700, 'Montserrat-Bold.ttf'],
  ['Montserrat', 800, 'Montserrat-ExtraBold.ttf'],
  ['Montserrat', 900, 'Montserrat-Black.ttf'],
  ['Poppins', 700, 'Poppins-Bold.ttf'],
  ['Poppins', 900, 'Poppins-Black.ttf'],
  ['Anton', 400, 'Anton-Regular.ttf'],
  ['Bebas Neue', 400, 'BebasNeue-Regular.ttf'],
  ['Archivo Black', 400, 'ArchivoBlack-Regular.ttf'],
  ['Luckiest Guy', 400, 'LuckiestGuy-Regular.ttf'],
  ['Permanent Marker', 400, 'PermanentMarker-Regular.ttf'],
];

const CHARS = [];
for (let c = 0x20; c <= 0x17f; c++) if (c < 0x7f || c > 0x9f) CHARS.push(c);
CHARS.push(0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026, 0x20ac);

function read(file) {
  const b = readFileSync(file);
  const tables = {};
  for (let i = 0; i < b.readUInt16BE(4); i++) {
    const at = 12 + i * 16;
    tables[b.toString('latin1', at, at + 4)] = b.readUInt32BE(at + 8);
  }
  const upm = b.readUInt16BE(tables.head + 18);
  const nH = b.readUInt16BE(tables.hhea + 34);
  // Cap height from OS/2 (version 2+), to centre capitals optically.
  const cap = b.readUInt16BE(tables['OS/2']) >= 2 ? b.readInt16BE(tables['OS/2'] + 88) : Math.round(upm * 0.7);
  const cmap = tables.cmap;
  let sub = 0;
  for (let i = 0; i < b.readUInt16BE(cmap + 2); i++) {
    const at = cmap + b.readUInt32BE(cmap + 4 + i * 8 + 4);
    if (b.readUInt16BE(at) === 4) sub = at;
  }
  if (!sub) throw new Error(`${file}: no format 4 cmap`);
  const segs = b.readUInt16BE(sub + 6) / 2;
  const glyph = (c) => {
    for (let i = 0; i < segs; i++) {
      const end = b.readUInt16BE(sub + 14 + i * 2);
      if (c > end) continue;
      const start = b.readUInt16BE(sub + 16 + segs * 2 + i * 2);
      if (c < start) return 0;
      const delta = b.readUInt16BE(sub + 16 + segs * 4 + i * 2);
      const roAt = sub + 16 + segs * 6 + i * 2;
      const ro = b.readUInt16BE(roAt);
      if (!ro) return (c + delta) & 0xffff;
      const g = b.readUInt16BE(roAt + ro + (c - start) * 2);
      return g ? (g + delta) & 0xffff : 0;
    }
    return 0;
  };
  const width = (g) => b.readUInt16BE(tables.hmtx + Math.min(g, nH - 1) * 4);
  return {
    cap: Math.round((cap / upm) * 1000),
    // Thousandths of an em, in CHARS order; 0 where the font has no such letter.
    widths: CHARS.map((c) => {
      const g = glyph(c);
      return g ? Math.round((width(g) / upm) * 1000) : 0;
    }),
  };
}

const out = {
  chars: CHARS.map((c) => String.fromCharCode(c)).join(''),
  fonts: FONTS.map(([family, weight, file]) => ({
    family,
    weight,
    file,
    ...read(path.join(root, 'public', 'fonts', 'captions', file)),
  })),
};
const target = path.join(root, 'src', 'lib', 'design', 'font-metrics.json');
writeFileSync(target, JSON.stringify(out).replace(/\{"family"/g, '\n{"family"') + '\n');
console.log(`[fonts] ${path.relative(root, target)}: ${out.fonts.length} fonts`);
