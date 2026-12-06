/**
 * Reading back a timeline edited in Premiere Pro (or DaVinci Resolve).
 *
 * ClipForge hands the user a package (services/editor-package.ts): the source
 * stretch on V1, the framed video with its zoom as Scale keyframes on V2, the
 * captions on V3. The user cuts it the way they want and exports it again as
 * Final Cut Pro XML (File > Export > Final Cut Pro XML). This reads that file
 * and says what the user did, in the clip's own terms:
 *
 *   - where the clip now starts and ends in the source;
 *   - which stretches they cut out in between (jump cuts);
 *   - how they zoomed (the Scale keyframes on the framed layer);
 *
 * which is what the clip is updated to, and what the pipeline learns from.
 *
 * Only the elements xmeml uses are read, so a small tolerant parser does
 * instead of a dependency.
 */
import type { TimeRange } from '@/lib/pauses';

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
    e[0] === '#'
      ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
      : (ENTITIES[e] ?? m),
  );

/** A well-formed XML document as a tree. Throws on what is not XML at all. */
export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<![^>]*>|<\?[\s\S]*?\?>|<\/\s*([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) {
      if (stack.length > 1 && top.name === m[2]) stack.pop();
    } else if (m[3]) {
      const attrs: Record<string, string> = {};
      for (const a of (m[4] ?? '').matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decode(a[2] ?? a[3] ?? '');
      const node: XmlNode = { name: m[3], attrs, children: [], text: '' };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6]) top.text += decode(m[6]);
  }
  if (!root.children.length) throw new Error('Not an XML file.');
  return root;
}

const child = (n: XmlNode | undefined, name: string) => n?.children.find((c) => c.name === name);
const kids = (n: XmlNode | undefined, name: string) => n?.children.filter((c) => c.name === name) ?? [];
const num = (n: XmlNode | undefined) => {
  const v = Number(n?.text.trim());
  return Number.isFinite(v) ? v : null;
};
function find(n: XmlNode, name: string): XmlNode | undefined {
  for (const c of n.children) {
    if (c.name === name) return c;
    const deep = find(c, name);
    if (deep) return deep;
  }
  return undefined;
}

function rateOf(n: XmlNode | undefined): number | null {
  const rate = child(n, 'rate');
  const timebase = num(child(rate, 'timebase'));
  if (!timebase) return null;
  return child(rate, 'ntsc')?.text.trim().toUpperCase() === 'TRUE' ? (timebase * 1000) / 1001 : timebase;
}

/** One piece of media laid on the timeline. Seconds. */
export interface TimelineItem {
  track: number;
  /** The media file's name ("Clip - source.mp4"). */
  file: string;
  /** On the timeline. */
  start: number;
  end: number;
  /** In the media. */
  in: number;
  out: number;
  /** Scale keyframes, timeline seconds and percent; a single value is one key at the item's start. */
  scale: Array<{ t: number; percent: number }>;
}

export interface ParsedTimeline {
  name: string | null;
  fps: number;
  durationSec: number;
  width: number | null;
  height: number | null;
  video: TimelineItem[];
}

/** The sequence in an xmeml file: its video items, in seconds. */
export function readXmeml(xml: string): ParsedTimeline {
  const root = parseXml(xml);
  const sequence = find(root, 'sequence');
  if (!sequence) throw new Error('This XML has no sequence. Export it from Premiere with File > Export > Final Cut Pro XML.');
  const fps = rateOf(sequence) ?? 30;
  const media = child(sequence, 'media');
  const videoNode = child(media, 'video');
  const format = child(child(videoNode, 'format'), 'samplecharacteristics');

  // Files are written in full once, then referred to by id.
  const files = new Map<string, string>();
  const fileName = (f: XmlNode | undefined) => {
    if (!f) return '';
    const id = f.attrs.id;
    const name = child(f, 'name')?.text.trim() || decodeURIComponent(child(f, 'pathurl')?.text.trim().split('/').pop() ?? '');
    if (id && name) files.set(id, name);
    return name || (id ? files.get(id) ?? '' : '');
  };
  // A first pass so references that come before the full file still resolve.
  const walk = (n: XmlNode) => {
    if (n.name === 'file') fileName(n);
    n.children.forEach(walk);
  };
  walk(sequence);

  const video: TimelineItem[] = [];
  kids(videoNode, 'track').forEach((track, ti) => {
    for (const item of kids(track, 'clipitem')) {
      if (child(item, 'enabled')?.text.trim().toUpperCase() === 'FALSE') continue;
      const itemFps = rateOf(item) ?? fps;
      const start = num(child(item, 'start'));
      const end = num(child(item, 'end'));
      const inF = num(child(item, 'in'));
      const outF = num(child(item, 'out'));
      if (start === null || end === null || inF === null || outF === null || start < 0 || end <= start) continue;
      const it: TimelineItem = {
        track: ti + 1,
        file: fileName(child(item, 'file')),
        start: start / fps,
        end: end / fps,
        in: inF / itemFps,
        out: outF / itemFps,
        scale: [],
      };
      // Basic Motion > Scale.
      for (const filter of kids(item, 'filter')) {
        const effect = child(filter, 'effect');
        for (const p of kids(effect, 'parameter')) {
          if (child(p, 'parameterid')?.text.trim().toLowerCase() !== 'scale') continue;
          const keys = kids(p, 'keyframe')
            .map((k) => ({ when: num(child(k, 'when')), value: num(child(k, 'value')) }))
            .filter((k): k is { when: number; value: number } => k.when !== null && k.value !== null);
          if (keys.length) {
            // `when` counts frames in the media, from the item's in point
            // when it is past it; otherwise from the item's own start.
            const fromIn = inF > 0 && keys.every((k) => k.when >= inF - 1);
            it.scale = keys.map((k) => ({ t: it.start + (k.when - (fromIn ? inF : 0)) / itemFps, percent: k.value }));
          } else {
            const v = num(child(p, 'value'));
            if (v !== null) it.scale = [{ t: it.start, percent: v }];
          }
        }
      }
      video.push(it);
    }
  });
  video.sort((a, b) => a.track - b.track || a.start - b.start);

  return {
    name: child(sequence, 'name')?.text.trim() || null,
    fps,
    durationSec: (num(child(sequence, 'duration')) ?? 0) / fps,
    width: num(child(format, 'width')),
    height: num(child(format, 'height')),
    video,
  };
}

/** What the user did to the clip in the editor, in source seconds. */
export interface PremiereEdit {
  start: number;
  end: number;
  /** Stretches cut out between start and end, source seconds. */
  removed: TimeRange[];
  /** The zoom the user left on the framed layer: clip seconds (before the cuts) and zoom factor. */
  zoom: Array<{ t: number; z: number }> | null;
  /** Pieces kept, for the log. */
  pieces: number;
  /** Output length. */
  durationSec: number;
}

/**
 * Turn an edited timeline into the clip's new edges, cuts and zoom.
 *
 * `offset` is where the package's source file starts in the clip's source
 * (the clip start minus its handle); 0 when the XML pointed at the whole
 * source. `original` is the clip as it was exported: how the framed layer's
 * time maps back to the source when the user only cut that layer.
 */
export function editFromTimeline(
  timeline: ParsedTimeline,
  options: {
    offset: number;
    original: { start: number; end: number; removed: TimeRange[] };
    /** Base scale of the framed layer (100 unless the export set another). */
    baseScale?: number;
  },
): PremiereEdit {
  const isSource = (f: string) => /source/i.test(f) || (!/framed|captions|render/i.test(f) && /\.(mp4|mov|mkv|m4v|webm)$/i.test(f));
  const isFramed = (f: string) => /framed/i.test(f);

  // Source time of each kept piece, in timeline order.
  let pieces: Array<{ a: number; b: number; at: number }> = timeline.video
    .filter((v) => isSource(v.file))
    .map((v) => ({ a: options.offset + v.in, b: options.offset + v.out, at: v.start }));

  const framed = timeline.video.filter((v) => isFramed(v.file));
  if (!pieces.length && framed.length) {
    // Only the framed layer is on the timeline: its media time is the old
    // output timeline, which maps back through the old cuts.
    const back = (outT: number) => {
      let t = outT;
      for (const r of options.original.removed) {
        if (t >= r.start) t += r.end - r.start;
        else break;
      }
      return options.original.start + t;
    };
    pieces = framed.map((v) => ({ a: back(v.in), b: back(v.out), at: v.start }));
  }
  if (!pieces.length) {
    throw new Error('No piece of the clip’s video was found on the timeline. Keep the “source” or “framed” media from the ClipForge package on it.');
  }

  pieces.sort((x, y) => x.at - y.at);
  // A piece laid over another (the same stretch on two tracks) counts once.
  const ordered: typeof pieces = [];
  for (const p of pieces) {
    const last = ordered[ordered.length - 1];
    if (last && p.at < last.at + (last.b - last.a) - 0.02 && Math.abs(p.a - last.a) < 0.05) continue;
    ordered.push(p);
  }

  const start = Math.min(...ordered.map((p) => p.a));
  const end = Math.max(...ordered.map((p) => p.b));
  // The cuts: whatever of [start, end] no piece covers. Pieces put out of
  // order on the timeline cannot be expressed as cuts; their union is kept.
  const covered = [...ordered].sort((x, y) => x.a - y.a);
  const removed: TimeRange[] = [];
  let cursor = start;
  for (const p of covered) {
    if (p.a > cursor + 0.04) removed.push({ start: round3(cursor), end: round3(p.a) });
    cursor = Math.max(cursor, p.b);
  }

  // Zoom: the Scale keyframes on the framed layer, timeline seconds, mapped
  // to clip seconds through the new cuts.
  let zoom: PremiereEdit['zoom'] = null;
  const base = options.baseScale ?? 100;
  const keys = framed.flatMap((v) => v.scale);
  if (keys.length) {
    const rel = removed.map((r) => ({ start: r.start - start, end: r.end - start }));
    const toClip = (outT: number) => {
      let t = outT;
      for (const r of rel) {
        if (t >= r.start) t += r.end - r.start;
        else break;
      }
      return t;
    };
    zoom = keys
      .map((k) => ({ t: round3(toClip(Math.max(0, k.t))), z: Math.round(Math.max(0.5, Math.min(4, k.percent / base)) * 1000) / 1000 }))
      .sort((a, b) => a.t - b.t)
      .filter((k, i, all) => i === 0 || k.t - all[i - 1].t > 0.01);
  }

  const durationSec = round3(ordered.reduce((s, p) => s + (p.b - p.a), 0));
  return { start: round3(start), end: round3(end), removed, zoom, pieces: ordered.length, durationSec };
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;
