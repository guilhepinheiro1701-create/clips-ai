/**
 * A clip as an editing timeline: Final Cut Pro 7 XML ("xmeml"), the one
 * interchange format both Premiere Pro and DaVinci Resolve import.
 *
 * The sequence points at the original source file, not the render, so the
 * editor can pull an edge out past where ClipForge cut it (OpusClip offers 30
 * s of handles; here the whole source is there). Each stretch kept between
 * cut pauses becomes its own clip on the timeline, back to back, so jump cuts
 * arrive as cuts. The sequence has the clip's aspect ratio with the source
 * scaled to fill it, centred; the animated tracking is in the rendered MP4,
 * and captions come as an SRT on the same timeline.
 */
import { round } from '@/lib/utils';
import { keptSegments, type TimeRange } from '@/lib/pauses';

export interface XmemlInput {
  name: string;
  /** Absolute path of the source on this machine, or just its file name. */
  sourcePath: string;
  sourceDurationSec: number;
  sourceWidth: number;
  sourceHeight: number;
  sourceFps: number;
  hasAudio: boolean;
  /** Clip edges in source seconds. */
  start: number;
  end: number;
  /** Cut pauses in clip seconds (clipRemovals). */
  removed: TimeRange[];
  /** The sequence frame: the clip's aspect ratio. */
  width: number;
  height: number;
  /**
   * Finished layers stacked above the source, each on its own video track and
   * as long as the timeline: the framed video, the captions. Each is made at
   * the sequence size, so it sits at 100% with no motion of its own.
   */
  layers?: XmemlLayer[];
}

export interface XmemlLayer {
  name: string;
  /** Relative to the XML, like sourcePath. */
  path: string;
  durationSec: number;
  /** Scale over time in timeline seconds (100 = the frame), one Scale keyframe each. */
  scale?: Array<{ t: number; percent: number }>;
}

/** xmeml describes a rate as an integer timebase plus an NTSC flag (×1000/1001). */
export function xmemlRate(fps: number): { timebase: number; ntsc: boolean; fps: number } {
  const f = fps > 0 && Number.isFinite(fps) ? fps : 30;
  const timebase = Math.round(f);
  const ntsc = Math.abs(f - (timebase * 1000) / 1001) < Math.abs(f - timebase);
  return { timebase, ntsc, fps: ntsc ? (timebase * 1000) / 1001 : timebase };
}

/** A local path as the file URL xmeml wants: forward slashes, each segment encoded. */
export function fileUrl(absPath: string): string {
  const p = absPath.replace(/\\/g, '/');
  const encoded = p
    .split('/')
    .map((seg, i) => (i === 0 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
    .join('/');
  return `file://localhost${encoded.startsWith('/') ? '' : '/'}${encoded}`;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function buildXmeml(input: XmemlInput): string {
  const rate = xmemlRate(input.sourceFps);
  const frames = (sec: number) => Math.round(sec * rate.fps);
  const rateXml = `<rate><timebase>${rate.timebase}</timebase><ntsc>${rate.ntsc ? 'TRUE' : 'FALSE'}</ntsc></rate>`;
  const duration = input.end - input.start;
  const kept = keptSegments(duration, input.removed);

  // Back to back on the timeline; each takes its piece of the source.
  let at = 0;
  const pieces = kept.map((k) => {
    const len = frames(k.end) - frames(k.start);
    const piece = { in: frames(input.start + k.start), out: frames(input.start + k.start) + len, start: at, end: at + len };
    at += len;
    return piece;
  });
  const total = at;
  const fileName = input.sourcePath.split(/[\\/]/).pop() || 'source';
  // Fill the frame: the larger of the two ratios, as a percentage.
  const scale = round(Math.max(input.width / input.sourceWidth, input.height / input.sourceHeight) * 100, 3);

  const file = (first: boolean) =>
    first
      ? `<file id="file-1"><name>${esc(fileName)}</name><pathurl>${esc(
          // An absolute path becomes a file URL. A relative one (a package's
          // media/ folder) stays relative to the XML, segments encoded.
          /^([\\/]|[A-Za-z]:)/.test(input.sourcePath)
            ? fileUrl(input.sourcePath)
            : input.sourcePath.split(/[\\/]/).map(encodeURIComponent).join('/'),
        )}</pathurl>${rateXml}<duration>${frames(input.sourceDurationSec)}</duration>` +
        `<media><video><samplecharacteristics><width>${input.sourceWidth}</width><height>${input.sourceHeight}</height></samplecharacteristics></video>` +
        (input.hasAudio
          ? '<audio><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics><channelcount>2</channelcount></audio>'
          : '') +
        `</media></file>`
      : '<file id="file-1"/>';

  const motion =
    `<filter><effect><name>Basic Motion</name><effectid>basic</effectid><effectcategory>motion</effectcategory><effecttype>motion</effecttype><mediatype>video</mediatype>` +
    `<parameter><parameterid>scale</parameterid><name>Scale</name><valuemin>0</valuemin><valuemax>1000</valuemax><value>${scale}</value></parameter>` +
    `</effect></filter>`;

  let first = true;
  const videoItems = pieces
    .map((p, i) => {
      const item =
        `<clipitem id="v-${i + 1}"><name>${esc(input.name)}</name><enabled>TRUE</enabled><duration>${frames(input.sourceDurationSec)}</duration>${rateXml}` +
        `<start>${p.start}</start><end>${p.end}</end><in>${p.in}</in><out>${p.out}</out>${file(first)}${motion}` +
        (input.hasAudio
          ? `<link><linkclipref>v-${i + 1}</linkclipref><mediatype>video</mediatype><trackindex>1</trackindex><clipindex>${i + 1}</clipindex></link>` +
            [1, 2]
              .map((t) => `<link><linkclipref>a${t}-${i + 1}</linkclipref><mediatype>audio</mediatype><trackindex>${t}</trackindex><clipindex>${i + 1}</clipindex></link>`)
              .join('')
          : '') +
        `</clipitem>`;
      first = false;
      return item;
    })
    .join('');

  const audioTracks = input.hasAudio
    ? [1, 2]
        .map(
          (t) =>
            `<track>${pieces
              .map(
                (p, i) =>
                  `<clipitem id="a${t}-${i + 1}"><name>${esc(input.name)}</name><enabled>TRUE</enabled><duration>${frames(input.sourceDurationSec)}</duration>${rateXml}` +
                  `<start>${p.start}</start><end>${p.end}</end><in>${p.in}</in><out>${p.out}</out>${file(false)}` +
                  `<sourcetrack><mediatype>audio</mediatype><trackindex>${t}</trackindex></sourcetrack></clipitem>`,
              )
              .join('')}</track>`,
        )
        .join('')
    : '';

  const relative = (p: string) => p.split(/[\\/]/).map(encodeURIComponent).join('/');
  const layerTracks = (input.layers ?? [])
    .map((layer, i) => {
      const id = `file-${i + 2}`;
      const len = Math.min(total, frames(layer.durationSec));
      const media =
        `<file id="${id}"><name>${esc(layer.path.split(/[\\/]/).pop() || layer.name)}</name><pathurl>${esc(relative(layer.path))}</pathurl>${rateXml}` +
        `<duration>${frames(layer.durationSec)}</duration><media><video><samplecharacteristics><width>${input.width}</width><height>${input.height}</height>` +
        `</samplecharacteristics></video></media></file>`;
      const keys = layer.scale?.length
        ? layer.scale.map((k) => `<keyframe><when>${frames(k.t)}</when><value>${round(k.percent, 2)}</value></keyframe>`).join('')
        : '';
      const scaleParam = keys
        ? `<filter><effect><name>Basic Motion</name><effectid>basic</effectid><effectcategory>motion</effectcategory><effecttype>motion</effecttype><mediatype>video</mediatype>` +
          `<parameter><parameterid>scale</parameterid><name>Scale</name><valuemin>0</valuemin><valuemax>1000</valuemax>${keys}</parameter></effect></filter>`
        : '';
      return (
        `<track><clipitem id="layer-${i + 1}"><name>${esc(layer.name)}</name><enabled>TRUE</enabled><duration>${frames(layer.durationSec)}</duration>${rateXml}` +
        `<start>0</start><end>${len}</end><in>0</in><out>${len}</out>${media}${scaleParam}</clipitem></track>`
      );
    })
    .join('');

  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n' +
    `<xmeml version="4"><sequence id="sequence-1"><name>${esc(input.name)}</name><duration>${total}</duration>${rateXml}` +
    `<media><video><format><samplecharacteristics>${rateXml}<width>${input.width}</width><height>${input.height}</height>` +
    `<pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></format>` +
    `<track>${videoItems}</track>${layerTracks}</video>` +
    `<audio><numOutputChannels>2</numOutputChannels>${audioTracks}</audio></media></sequence></xmeml>\n`
  );
}
