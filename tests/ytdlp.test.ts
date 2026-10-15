/**
 * Importing from a video platform.
 *
 * The host allowlist gets the most attention here, because it is the security
 * boundary: the direct importer resolves DNS and refuses private ranges, and
 * yt-dlp does its own resolving, so anything that slips past this list slips
 * past that guard entirely.
 *
 * The rest is driven by a stand-in binary that speaks yt-dlp's formats — its
 * JSON, its progress lines, its error wording — so the wrapper is tested
 * without a network. The real binary was separately confirmed to accept the
 * same argument set.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { resetEnvCache } from '@/lib/env';
import {
  YtDlpError,
  downloadRemoteVideo,
  isSupportedPlatform,
  platformFor,
  probeRemoteVideo,
  ytDlpVersion,
} from '@/video/ytdlp';

const STUB = path.resolve('tests/stubs/fake-ytdlp.mjs');
const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

beforeEach(() => {
  process.env.YTDLP_PATH = STUB;
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('FAKE_YTDLP_')) delete process.env[key];
  }
  resetEnvCache();
  void ytDlpVersion(true);
});

describe('which links are accepted', () => {
  it.each([
    'https://www.youtube.com/watch?v=abc',
    'https://youtube.com/watch?v=abc',
    'https://m.youtube.com/watch?v=abc',
    'https://youtu.be/abc',
    'https://vimeo.com/123',
    'https://www.twitch.tv/videos/123',
    'https://www.tiktok.com/@someone/video/123',
  ])('accepts %s', (url) => {
    expect(isSupportedPlatform(url)).toBe(true);
  });

  it.each([
    // The one that matters: a lookalike host must not be treated as YouTube.
    'https://youtube.com.evil.example/watch?v=abc',
    'https://notyoutube.com/watch?v=abc',
    'https://evil.example/?x=youtube.com',
    // And nothing that could point the downloader at our own network.
    'http://localhost:3000/admin',
    'http://127.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'file:///etc/passwd',
    'not a url at all',
  ])('refuses %s', (url) => {
    expect(isSupportedPlatform(url)).toBe(false);
  });

  it('names the platform it matched', () => {
    expect(platformFor('https://m.youtube.com/watch?v=a')).toBe('youtube.com');
    expect(platformFor('https://youtu.be/a')).toBe('youtu.be');
    expect(platformFor('https://example.com/a.mp4')).toBeNull();
  });

  it('refuses an unsupported host before running anything', async () => {
    const err = await probeRemoteVideo('http://127.0.0.1/x').catch((e) => e);
    expect(err).toBeInstanceOf(YtDlpError);
    expect(err.code).toBe('unsupported');
  });
});

describe('reading the metadata', () => {
  it('returns what the importer needs to decide', async () => {
    const info = await probeRemoteVideo(YT);
    expect(info).toMatchObject({
      title: 'How we grew to 100k subscribers',
      durationSec: 1830,
      extractor: 'Youtube',
      uploader: 'Canal do Guilherme',
      filesizeBytes: 180_000_000,
    });
    expect(info.webpageUrl).toContain('youtube.com');
  });

  it('never asks for a whole playlist', async () => {
    const out = `/tmp/ytdlp-args-${Date.now()}.json`;
    process.env.FAKE_YTDLP_ARGS_OUT = out;
    try {
      await probeRemoteVideo(YT);
      const args = JSON.parse(readFileSync(out, 'utf8')) as string[];
      // One pasted playlist link should not become two hundred downloads.
      expect(args).toContain('--no-playlist');
      expect(args).toContain('--skip-download');
      expect(args).toContain('--ignore-config');
    } finally {
      rmSync(out, { force: true });
      delete process.env.FAKE_YTDLP_ARGS_OUT;
    }
  });

  it('takes the first video when a playlist comes back anyway', async () => {
    process.env.FAKE_YTDLP_PLAYLIST = '1';
    const info = await probeRemoteVideo(YT);
    expect(info.title).toBe('How we grew to 100k subscribers');
  });

  it('treats unparseable output as a failure, not as an empty video', async () => {
    process.env.FAKE_YTDLP_BAD_JSON = '1';
    const err = await probeRemoteVideo(YT).catch((e) => e);
    expect(err).toBeInstanceOf(YtDlpError);
    expect(err.code).toBe('failed');
  });

  it.each([
    ['private', 'private'],
    ['unavailable', 'unavailable_video'],
    ['unsupported', 'unsupported'],
    ['other', 'failed'],
  ])('maps a %s failure to %s', async (mode, code) => {
    process.env.FAKE_YTDLP_FAIL = mode;
    const err = await probeRemoteVideo(YT).catch((e) => e);
    expect(err.code).toBe(code);
  });
});

describe('downloading', () => {
  let cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    for (const c of cleanups) await c();
    cleanups = [];
  });

  it('produces a file and reports progress on the way', async () => {
    const seen: number[] = [];
    const result = await downloadRemoteVideo(YT, {
      maxBytes: 1024 * 1024 * 1024,
      onProgress: (f) => seen.push(f),
    });
    cleanups.push(result.cleanup);

    expect(result.sizeBytes).toBe(2_000_000);
    expect(readFileSync(result.path).subarray(4, 8).toString()).toBe('ftyp');

    expect(seen.at(-1)).toBe(1);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
  });

  it('caps the download at UPLOAD_LIMIT_BYTES, in the downloader itself', async () => {
    const out = `/tmp/ytdlp-dl-args-${Date.now()}.json`;
    process.env.FAKE_YTDLP_ARGS_OUT = out;
    try {
      const result = await downloadRemoteVideo(YT, { maxBytes: 5_000_000 });
      cleanups.push(result.cleanup);
      const args = JSON.parse(readFileSync(out, 'utf8')) as string[];
      expect(args[args.indexOf('--max-filesize') + 1]).toBe('5000000');
      expect(args).toContain('--no-playlist');
      // A vertical short needs no more than 1080p.
      expect(args.join(' ')).toContain('height<=1080');
    } finally {
      rmSync(out, { force: true });
      delete process.env.FAKE_YTDLP_ARGS_OUT;
    }
  });

  it('fails loudly when the video was skipped for being too big', async () => {
    // yt-dlp exits 0 in this case, so an unchecked caller would carry on with
    // no file and report success.
    process.env.FAKE_YTDLP_BYTES = '90000000';
    const err = await downloadRemoteVideo(YT, { maxBytes: 1_000_000 }).catch((e) => e);
    expect(err).toBeInstanceOf(YtDlpError);
    expect(err.message).toMatch(/larger than UPLOAD_LIMIT_BYTES/i);
  });

  it('ignores the leftover .part file when picking the result', async () => {
    process.env.FAKE_YTDLP_LEAVE_PART = '1';
    const result = await downloadRemoteVideo(YT, { maxBytes: 1024 * 1024 * 1024 });
    cleanups.push(result.cleanup);
    // The .part is deliberately the larger file; picking it would hand the
    // pipeline a half-written video.
    expect(result.path.endsWith('.part')).toBe(false);
    expect(result.filename).toBe('source.mp4');
  });

  it('cleans up after itself', async () => {
    const result = await downloadRemoteVideo(YT, { maxBytes: 1024 * 1024 * 1024 });
    await result.cleanup();
    expect(() => readFileSync(result.path)).toThrow();
  });
});
