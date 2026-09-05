#!/usr/bin/env node
/**
 * Stands in for whisper.cpp's CLI.
 *
 * Reads the same flags the real binary takes and writes the same JSON shape,
 * so the adapter can be tested without a 574 MB model and a minute of CPU.
 * Token-per-row output is what `-ml 1` produces, and it is what the adapter
 * has to regroup into sentences.
 */
import { writeFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : null;
};

if (argv.includes('--help')) {
  console.log('usage: whisper-cli [options] file0 file1 ...');
  process.exit(0);
}

const out = flag('-of');
if (!out) {
  console.error('fake-whisper: no -of given');
  process.exit(1);
}

// One row per token, millisecond offsets — exactly whisper.cpp's -oj -ml 1.
const tokens = [
  ['This', 0, 320], ['is', 320, 460], ['the', 460, 600], ['first', 600, 900],
  ['sentence.', 900, 1400],
  ['And', 1600, 1800], ['here', 1800, 2050], ['is', 2050, 2200],
  ['another', 2200, 2700], ['one.', 2700, 3100],
];

writeFileSync(
  `${out}.json`,
  JSON.stringify({
    result: { language: flag('-l') ?? 'en' },
    transcription: tokens.map(([text, from, to]) => ({
      offsets: { from, to },
      text: ` ${text}`,
    })),
  }),
);

// The real binary logs to stderr; make sure that is tolerated.
console.error('whisper_print_timings: total time = 123.45 ms');
