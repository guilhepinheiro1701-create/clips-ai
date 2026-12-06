/** The pieces of the Premiere / Resolve package: the ZIP writer and a timeline pointing into it. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { writeZip } from '@/lib/zip';
import { buildXmeml } from '@/lib/xmeml';

/** Read a stored ZIP back from its central directory, checking each CRC. */
function readZip(buf: Buffer): Map<string, Buffer> {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const files = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(at)).toBe(0x02014b50);
    const crc = buf.readUInt32LE(at + 16);
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const offset = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString('utf8');
    expect(buf.readUInt32LE(offset)).toBe(0x04034b50);
    const localName = buf.readUInt16LE(offset + 26);
    const data = buf.subarray(offset + 30 + localName, offset + 30 + localName + size);
    expect(crc32(data)).toBe(crc);
    files.set(name, data);
    at += 46 + nameLen;
  }
  return files;
}

describe('ZIP writer', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'cf-zip-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('stores text and files, names in UTF-8, readable back with matching CRCs', async () => {
    const media = path.join(dir, 'source.mp4');
    const bytes = Buffer.alloc(300_000, 7);
    bytes.write('not really a video', 1000);
    await writeFile(media, bytes);
    const out = path.join(dir, 'p.zip');
    await writeZip(out, [
      { name: 'Clipe ação/Clipe ação.xml', data: '<xmeml/>' },
      { name: 'Clipe ação/media/Clipe ação - source.mp4', path: media },
    ]);
    const files = readZip(await readFile(out));
    expect([...files.keys()]).toEqual(['Clipe ação/Clipe ação.xml', 'Clipe ação/media/Clipe ação - source.mp4']);
    expect(files.get('Clipe ação/Clipe ação.xml')!.toString()).toBe('<xmeml/>');
    expect(files.get('Clipe ação/media/Clipe ação - source.mp4')!.equals(bytes)).toBe(true);
  });
});

describe('a timeline inside a package', () => {
  const base = {
    name: 'Clip',
    sourceDurationSec: 64,
    sourceWidth: 1920,
    sourceHeight: 1080,
    sourceFps: 30,
    hasAudio: true,
    start: 2,
    end: 62,
    removed: [],
    width: 1080,
    height: 1920,
  };

  it('points at media/ relative to the XML', () => {
    const xml = buildXmeml({ ...base, sourcePath: 'media/Ser petista - source.mp4' });
    expect(xml).toContain('<pathurl>media/Ser%20petista%20-%20source.mp4</pathurl>');
  });

  it('stacks each layer on its own track above the source, zoom as Scale keyframes', () => {
    const xml = buildXmeml({
      ...base,
      sourcePath: 'media/a - source.mp4',
      layers: [
        { name: 'framed', path: 'media/a - framed.mp4', durationSec: 60, scale: [{ t: 0, percent: 100 }, { t: 2, percent: 130 }] },
        { name: 'captions', path: 'media/a - captions.mov', durationSec: 60 },
      ],
    });
    const video = xml.slice(xml.indexOf('</format>'), xml.indexOf('<numOutputChannels>'));
    expect(video.match(/<track>/g)).toHaveLength(3);
    expect(video.indexOf('a%20-%20framed.mp4')).toBeLessThan(video.indexOf('a%20-%20captions.mov'));
    expect(xml).toContain('<keyframe><when>60</when><value>130</value></keyframe>');
    expect(xml).toContain('<file id="file-3">');
  });

  it('still writes a file URL for an absolute path', () => {
    expect(buildXmeml({ ...base, sourcePath: '/appdata/files/a.mp4' })).toContain('<pathurl>file://localhost/appdata/files/a.mp4</pathurl>');
  });
});
