/**
 * Colour, as one matrix: the preview gives it to an SVG feColorMatrix, the
 * export to ffmpeg's lutrgb + colorchannelmixer. Brightness and contrast work
 * on the values as they are stored (like CSS filters), then saturation and
 * warmth mix the channels.
 */
import { clamp, round } from '@/lib/utils';
import type { Look } from './schema';

export const NEUTRAL_LOOK: Look = { brightness: 1, contrast: 1, saturation: 1, warmth: 0, sharpen: 0, vignette: 0 };

export function resolveLook(look: Partial<Look> | null | undefined): Look | null {
  if (!look) return null;
  const l = { ...NEUTRAL_LOOK, ...look };
  return (Object.keys(NEUTRAL_LOOK) as Array<keyof Look>).every((k) => Math.abs(l[k] - NEUTRAL_LOOK[k]) < 0.005) ? null : l;
}

/** Ready-made looks. `vivo` is the punchy grade highlight channels put on footage. */
export const LOOKS: Record<string, Partial<Look>> = {
  vivo: { contrast: 1.12, saturation: 1.35, sharpen: 0.3 },
  cinema: { contrast: 1.1, saturation: 0.88, warmth: 0.12, vignette: 0.35 },
  frio: { contrast: 1.06, saturation: 0.95, warmth: -0.35 },
  quente: { saturation: 1.12, warmth: 0.35 },
  pb: { saturation: 0, contrast: 1.12 },
  claro: { brightness: 1.14, contrast: 1.03, saturation: 1.05 },
};

const LUMA = [0.2126, 0.7152, 0.0722];

/** Rows R, G, B of the channel mix, and the gain and offset (0-1) applied before it. */
export function lookMatrix(look: Look): { mix: number[][]; gain: number; offset: number } {
  const s = look.saturation;
  const warm = [1 + 0.14 * look.warmth, 1 + 0.02 * look.warmth, 1 - 0.14 * look.warmth];
  const mix = [0, 1, 2].map((row) => [0, 1, 2].map((col) => clamp(round(warm[row]! * (LUMA[col]! * (1 - s) + (row === col ? s : 0)), 4), -2, 2)));
  return { mix, gain: round(look.brightness * look.contrast, 4), offset: round(0.5 * (1 - look.contrast), 4) };
}

/** The same as a feColorMatrix `values` string. */
export function lookColorMatrix(look: Look): string {
  const { mix, gain, offset } = lookMatrix(look);
  const rows = mix.map((r) => [...r.map((v) => round(v * gain, 4)), 0, round(r.reduce((a, b) => a + b, 0) * offset, 4)].join(' '));
  return `${rows.join(' ')} 0 0 0 1 0`;
}

/** ffmpeg filters, or an empty list when only the vignette (an overlay) is on. */
export function lookFilters(look: Look): string[] {
  const { mix, gain, offset } = lookMatrix(look);
  const out: string[] = [];
  const toned = Math.abs(gain - 1) > 0.002 || Math.abs(offset) > 0.002;
  const mixed = mix.some((r, i) => r.some((v, j) => Math.abs(v - (i === j ? 1 : 0)) > 0.002));
  if (toned || mixed) out.push('format=gbrap');
  if (toned) {
    const f = `clip(val*${gain}+${round(offset * 255, 2)},0,255)`;
    out.push(`lutrgb=r='${f}':g='${f}':b='${f}'`);
  }
  if (mixed) {
    const [r, g, b] = mix as [number[], number[], number[]];
    out.push(`colorchannelmixer=rr=${r[0]}:rg=${r[1]}:rb=${r[2]}:gr=${g[0]}:gg=${g[1]}:gb=${g[2]}:br=${b[0]}:bg=${b[1]}:bb=${b[2]}`);
  }
  if (look.sharpen > 0.01) out.push(`unsharp=5:5:${round(look.sharpen * 1.4, 2)}:5:5:0`);
  return out;
}
