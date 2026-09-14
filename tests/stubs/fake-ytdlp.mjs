#!/usr/bin/env node
/**
 * Stands in for yt-dlp.
 *
 * Reads the same flags and writes the same shapes — single-line JSON for
 * --dump-single-json, `[download]  NN.N%` progress lines, and yt-dlp's own
 * error wording on stderr — so the wrapper can be tested without a network.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : null;
};

if (argv.includes('--version')) {
  console.log(process.env.FAKE_YTDLP_VERSION ?? '2026.08.19');
  process.exit(0);
}

if (process.env.FAKE_YTDLP_ARGS_OUT) {
  writeFileSync(process.env.FAKE_YTDLP_ARGS_OUT, JSON.stringify(argv));
}

// Simulated failures, worded the way yt-dlp words them.
const fail = process.env.FAKE_YTDLP_FAIL;
if (fail) {
  const messages = {
    private: 'ERROR: [youtube] abc: Private video. Sign in if you have been granted access to this video',
    unavailable: 'ERROR: [youtube] abc: Video unavailable. This video has been removed by the uploader',
    unsupported: 'ERROR: Unsupported URL: https://example.com/not-a-video',
    other: 'ERROR: unable to download video data: HTTP Error 500',
  };
  console.error(messages[fail] ?? messages.other);
  process.exit(1);
}

if (argv.includes('--dump-single-json')) {
  if (process.env.FAKE_YTDLP_BAD_JSON) {
    console.log('not json at all');
    process.exit(0);
  }
  const base = {
    id: 'dQw4w9WgXcQ',
    title: process.env.FAKE_YTDLP_TITLE ?? 'How we grew to 100k subscribers',
    duration: Number(process.env.FAKE_YTDLP_DURATION ?? 1830),
    extractor_key: 'Youtube',
    uploader: 'Canal do Guilherme',
    filesize_approx: Number(process.env.FAKE_YTDLP_SIZE ?? 180_000_000),
    thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxres.jpg',
    webpage_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  };
  const payload = process.env.FAKE_YTDLP_PLAYLIST
    ? { _type: 'playlist', title: 'A playlist', entries: [base, { ...base, title: 'Second video' }] }
    : base;
  console.log(JSON.stringify(payload));
  process.exit(0);
}

// Download mode.
const template = flag('-o');
if (!template) {
  console.error('ERROR: no output template');
  process.exit(1);
}
const dir = path.dirname(template);
mkdirSync(dir, { recursive: true });

const maxFilesize = Number(flag('--max-filesize') ?? Infinity);
const bytes = Number(process.env.FAKE_YTDLP_BYTES ?? 2_000_000);

for (const pct of [0, 25.5, 50.1, 75.9, 100.0]) {
  console.log(`[download]  ${pct.toFixed(1)}% of   26.10MiB at   9.12MiB/s ETA 00:01`);
}

if (bytes > maxFilesize) {
  // What yt-dlp actually does: says it is skipping, and exits 0.
  console.log(`[download] File is larger than max-filesize (${bytes} > ${maxFilesize}). Skipping`);
  process.exit(0);
}

writeFileSync(path.join(dir, 'source.mp4'), makeMp4(bytes));
if (process.env.FAKE_YTDLP_LEAVE_PART) {
  writeFileSync(path.join(dir, 'source.mp4.part'), Buffer.alloc(bytes * 2));
}

/** Enough of an MP4 header that a magic-byte sniff recognises it. */
function makeMp4(size) {
  const buf = Buffer.alloc(Math.max(size, 64));
  buf.writeUInt32BE(0x00000020, 0);
  buf.write('ftypisom', 4, 'ascii');
  buf.write('isomiso2avc1mp41', 16, 'ascii');
  return buf;
}
