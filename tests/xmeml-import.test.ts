import { describe, expect, it } from 'vitest';
import { buildXmeml } from '@/lib/xmeml';
import { editFromTimeline, parseXml, readXmeml } from '@/lib/xmeml-import';

const base = {
  name: 'Clip & co',
  sourcePath: 'media/Clip - source.mp4',
  sourceDurationSec: 34,
  sourceWidth: 1920,
  sourceHeight: 1080,
  sourceFps: 30,
  hasAudio: true,
  width: 1080,
  height: 1920,
};

describe('reading an edited timeline back', () => {
  it('parses entities, CDATA and self-closing tags', () => {
    const root = parseXml('<?xml version="1.0"?><!DOCTYPE x><a k="1 &amp; 2"><b/><c><![CDATA[<raw>]]></c><d>x &lt; y</d></a>');
    const a = root.children[0];
    expect(a.attrs.k).toBe('1 & 2');
    expect(a.children.map((c) => c.name)).toEqual(['b', 'c', 'd']);
    expect(a.children[1].text).toBe('<raw>');
    expect(a.children[2].text).toBe('x < y');
  });

  it('round-trips the package ClipForge exports, cuts and zoom included', () => {
    // Clip 100–130 s of the source; the package file starts at 98 s.
    const offset = 98;
    const xml = buildXmeml({
      ...base,
      start: 2,
      end: 32,
      removed: [{ start: 10, end: 12 }],
      layers: [
        { name: 'framed', path: 'media/Clip - framed.mp4', durationSec: 28, scale: [{ t: 0, percent: 100 }, { t: 5, percent: 130 }, { t: 6, percent: 100 }] },
        { name: 'captions', path: 'media/Clip - captions.mov', durationSec: 28 },
      ],
    });
    const timeline = readXmeml(xml);
    expect(timeline.fps).toBe(30);
    expect(timeline.video.filter((v) => /source/.test(v.file))).toHaveLength(2);
    const edit = editFromTimeline(timeline, { offset, original: { start: 100, end: 130, removed: [{ start: 10, end: 12 }] } });
    expect(edit.start).toBeCloseTo(100, 1);
    expect(edit.end).toBeCloseTo(130, 1);
    expect(edit.removed).toHaveLength(1);
    expect(edit.removed[0].start).toBeCloseTo(110, 1);
    expect(edit.removed[0].end).toBeCloseTo(112, 1);
    expect(edit.durationSec).toBeCloseTo(28, 1);
    // Zoom back in clip seconds: 1.3× at 5 s of output, before the cut.
    expect(edit.zoom?.find((k) => k.z > 1.2)?.t).toBeCloseTo(5, 1);
  });

  it('reads a Premiere edit: trimmed, a new jump cut, and a zoom', () => {
    // As Premiere writes it: file details once, then by id; frames at 30 fps.
    const rate = '<rate><timebase>30</timebase><ntsc>FALSE</ntsc></rate>';
    const file = '<file id="file-1"><name>Clip - source.mp4</name><pathurl>media/Clip%20-%20source.mp4</pathurl>' + rate + '</file>';
    const xml =
      `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE xmeml><xmeml version="4"><sequence id="s"><name>Edited</name><duration>600</duration>${rate}` +
      `<media><video><format><samplecharacteristics><width>1080</width><height>1920</height></samplecharacteristics></format>` +
      // Source 3 s–10 s, then 14 s–27 s of the package file.
      `<track><clipitem id="c1"><enabled>TRUE</enabled>${rate}<start>0</start><end>210</end><in>90</in><out>300</out>${file}</clipitem>` +
      `<clipitem id="c2"><enabled>TRUE</enabled>${rate}<start>210</start><end>600</end><in>420</in><out>810</out><file id="file-1"/></clipitem></track>` +
      `<track><clipitem id="f1"><enabled>TRUE</enabled>${rate}<start>0</start><end>600</end><in>0</in><out>600</out>` +
      `<file id="file-2"><name>Clip - framed.mp4</name></file>` +
      `<filter><effect><name>Basic Motion</name><parameter><parameterid>scale</parameterid><keyframe><when>0</when><value>100</value></keyframe>` +
      `<keyframe><when>300</when><value>150</value></keyframe></parameter></effect></filter></clipitem></track>` +
      `<track><clipitem id="off"><enabled>FALSE</enabled>${rate}<start>0</start><end>30</end><in>0</in><out>30</out><file id="file-1"/></clipitem></track>` +
      `</video></media></sequence></xmeml>`;
    const edit = editFromTimeline(readXmeml(xml), { offset: 98, original: { start: 100, end: 130, removed: [] } });
    expect(edit.start).toBeCloseTo(101, 3);
    expect(edit.end).toBeCloseTo(125, 3);
    expect(edit.removed).toEqual([{ start: 108, end: 112 }]);
    expect(edit.pieces).toBe(2);
    expect(edit.durationSec).toBeCloseTo(20, 3);
    // 10 s of output is past the 4 s cut at 7 s: clip time 14 s.
    expect(edit.zoom).toEqual([
      { t: 0, z: 1 },
      { t: 14, z: 1.5 },
    ]);
  });

  it('falls back to the framed layer when the source track was removed', () => {
    const rate = '<rate><timebase>30</timebase><ntsc>FALSE</ntsc></rate>';
    const xml =
      `<xmeml version="4"><sequence><duration>300</duration>${rate}<media><video>` +
      `<track><clipitem id="f1">${rate}<start>0</start><end>300</end><in>150</in><out>450</out><file id="f"><name>Clip - framed.mp4</name></file></clipitem></track>` +
      `</video></media></sequence></xmeml>`;
    // Old clip 100–130 with 2 s cut at 10 s: framed 5–15 s is clip 5–17 s.
    const edit = editFromTimeline(readXmeml(xml), { offset: 98, original: { start: 100, end: 130, removed: [{ start: 10, end: 12 }] } });
    expect(edit.start).toBeCloseTo(105, 3);
    expect(edit.end).toBeCloseTo(117, 3);
  });

  it('refuses a timeline without the clip on it', () => {
    const xml = '<xmeml><sequence><media><video><track></track></video></media></sequence></xmeml>';
    expect(() => editFromTimeline(readXmeml(xml), { offset: 0, original: { start: 0, end: 10, removed: [] } })).toThrow(/No piece/);
    expect(() => readXmeml('<foo/>')).toThrow(/no sequence/);
  });
});
