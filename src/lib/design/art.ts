/**
 * Every drawn (not filmed) layer as an SVG: text, shapes, custom SVG, and the
 * vignette. One function per thing, used by the preview and the export.
 */
import { round } from '@/lib/utils';
import type { ShapeLayer, SvgLayer, TextLayer } from './schema';
import { escapeXml, resolveTextStyle, textArt, type Art } from './text';

export interface Canvas {
  width: number;
  height: number;
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** The drawn layers at 9:16's 1080 px width; other shapes scale type by the short side. */
export function layerArt(layer: TextLayer | ShapeLayer | SvgLayer, canvas: Canvas): Art | null {
  const art = layer.kind === 'text' ? textLayerArt(layer, canvas) : layer.kind === 'shape' ? shapeArt(layer, canvas) : svgArt(layer, canvas);
  return art && layer.rotate ? rotateArt(art, layer.rotate) : art;
}

function textLayerArt(layer: TextLayer, canvas: Canvas): Art | null {
  return textArt(layer.text, resolveTextStyle(layer.preset, layer.style), {
    maxWidth: canvas.width * layer.maxWidth,
    maxLines: layer.maxLines,
    id: `t-${layer.id}`,
  });
}

function shapeArt(layer: ShapeLayer, canvas: Canvas): Art {
  const w = Math.max(2, layer.w * canvas.width);
  const h = Math.max(2, layer.h * canvas.height);
  const t = layer.thickness;
  const pad = Math.ceil(t / 2 + 3);
  const width = even(w + pad * 2);
  const height = even((layer.shape === 'arrow' || layer.shape === 'line' ? Math.max(t, h) : h) + pad * 2);
  const id = `s-${layer.id.replace(/[^\w-]/g, '')}`;
  const paint = layer.color2 ? `url(#${id})` : layer.color;
  const defs = layer.color2
    ? `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${layer.color}"/><stop offset="1" stop-color="${layer.color2}"/></linearGradient></defs>`
    : '';
  const cx = width / 2;
  const cy = height / 2;
  const n = (v: number) => round(v, 2);
  let body = '';
  switch (layer.shape) {
    case 'rect':
      body = `<rect x="${n(cx - w / 2)}" y="${n(cy - h / 2)}" width="${n(w)}" height="${n(h)}" rx="${n(Math.min(layer.radius, w / 2, h / 2))}" fill="${paint}"/>`;
      break;
    case 'ellipse':
      body = `<ellipse cx="${n(cx)}" cy="${n(cy)}" rx="${n(w / 2)}" ry="${n(h / 2)}" fill="${paint}"/>`;
      break;
    case 'ring':
      body = `<ellipse cx="${n(cx)}" cy="${n(cy)}" rx="${n(w / 2)}" ry="${n(h / 2)}" fill="none" stroke="${paint}" stroke-width="${n(t)}"/>`;
      break;
    case 'line':
      // A gradient on a perfectly flat line has no box to run in: draw it as a bar.
      body = `<rect x="${n(cx - w / 2)}" y="${n(cy - t / 2)}" width="${n(w)}" height="${n(t)}" rx="${n(t / 2)}" fill="${paint}"/>`;
      break;
    case 'arrow': {
      // Points right; `rotate` turns it.
      const head = Math.min(w * 0.5, Math.max(t * 2.4, h));
      const half = Math.max(t * 1.2, h / 2);
      body =
        `<path d="M ${n(cx - w / 2)} ${n(cy - t / 2)} H ${n(cx + w / 2 - head)} V ${n(cy - half)} L ${n(cx + w / 2)} ${n(cy)} L ${n(cx + w / 2 - head)} ${n(cy + half)} V ${n(cy + t / 2)} H ${n(cx - w / 2)} Z"` +
        ` fill="${paint}" stroke="#000000" stroke-opacity="0.35" stroke-width="3" stroke-linejoin="round"/>`;
      return wrap(defs + body, width, even(half * 2 + 8), 0, (even(half * 2 + 8) - height) / 2);
    }
  }
  return wrap(defs + body, width, height);
}

const wrap = (body: string, width: number, height: number, dx = 0, dy = 0): Art => ({
  svg:
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    (dx || dy ? `<g transform="translate(${dx} ${dy})">${body}</g>` : body) +
    '</svg>',
  width,
  height,
});

/** Why a custom SVG cannot be used, or null. It must draw by itself: no scripts, no outside files. */
export function svgProblem(svg: string): string | null {
  const s = svg.trim();
  if (!/^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(s) || !/<\/svg>\s*$/i.test(s)) return 'It must be one <svg>…</svg> element.';
  if (/<!DOCTYPE|<!ENTITY|<script|<foreignObject|<iframe|\son\w+\s*=|javascript:/i.test(s)) return 'Scripts, entities and foreignObject are not allowed.';
  if (/(?:href|src)\s*=\s*["'](?!#|data:image\/(?:png|jpe?g|webp);)/i.test(s) || /url\(\s*["']?(?!#)/i.test(s) || /@import/i.test(s)) {
    return 'It cannot load outside files: use data: images, or an image layer.';
  }
  if (!svgBox(s)) return 'It needs a viewBox (or a width and height).';
  return null;
}

function svgBox(svg: string): { w: number; h: number } | null {
  const tag = /<svg[^>]*>/i.exec(svg)?.[0] ?? '';
  const box = /viewBox\s*=\s*["']\s*[-\d.e]+[\s,]+[-\d.e]+[\s,]+([\d.e]+)[\s,]+([\d.e]+)/i.exec(tag);
  const w = Number(box?.[1] ?? /\swidth\s*=\s*["']([\d.]+)/i.exec(tag)?.[1]);
  const h = Number(box?.[2] ?? /\sheight\s*=\s*["']([\d.]+)/i.exec(tag)?.[1]);
  return w > 0 && h > 0 ? { w, h } : null;
}

function svgArt(layer: SvgLayer, canvas: Canvas): Art | null {
  if (svgProblem(layer.svg)) return null;
  const box = svgBox(layer.svg)!;
  const width = even(layer.w * canvas.width);
  const height = Math.min(8000, even((width * box.h) / box.w));
  const svg = layer.svg.trim().replace(/^<\?xml[^>]*>\s*/i, '');
  const tag = /<svg[^>]*>/i.exec(svg)![0];
  let sized = tag.replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*')/gi, '');
  if (!/viewBox/i.test(sized)) sized = sized.replace(/^<svg/i, `<svg viewBox="0 0 ${box.w} ${box.h}"`);
  if (!/xmlns\s*=/.test(sized)) sized = sized.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return { svg: svg.replace(tag, sized.replace(/^<svg/i, `<svg width="${width}" height="${height}"`)), width, height };
}

/** Turned about its centre, in a box that holds it. */
export function rotateArt(art: Art, degrees: number): Art {
  const a = (degrees * Math.PI) / 180;
  const width = even(Math.abs(art.width * Math.cos(a)) + Math.abs(art.height * Math.sin(a)) + 2);
  const height = even(Math.abs(art.width * Math.sin(a)) + Math.abs(art.height * Math.cos(a)) + 2);
  return {
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
      `<g transform="translate(${width / 2} ${height / 2}) rotate(${round(degrees, 2)}) translate(${-art.width / 2} ${-art.height / 2})">${art.svg}</g></svg>`,
    width,
    height,
  };
}

/** Darkened corners, over the whole picture. */
export function vignetteArt(strength: number, canvas: Canvas): Art {
  const { width, height } = canvas;
  return {
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs>` +
      `<radialGradient id="vg" cx="0.5" cy="0.5" r="0.75"><stop offset="0.45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${round(strength * 0.9, 3)}"/></radialGradient></defs>` +
      `<rect width="${width}" height="${height}" fill="url(#vg)"/></svg>`,
    width,
    height,
  };
}

/** The outline of a media layer: its border, drawn just inside its edge. */
export function borderArt(width: number, height: number, radius: number, color: string, thickness: number): Art {
  return {
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
      `<rect x="${thickness / 2}" y="${thickness / 2}" width="${width - thickness}" height="${height - thickness}" rx="${Math.max(0, radius - thickness / 2)}" fill="none" stroke="${escapeXml(color)}" stroke-width="${thickness}"/></svg>`,
    width,
    height,
  };
}
