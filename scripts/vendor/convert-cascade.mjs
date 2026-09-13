#!/usr/bin/env node
/**
 * Turn OpenCV's Haar cascade XML into the compact form the detector loads.
 *
 *   node scripts/vendor/convert-cascade.mjs cascade.xml src/video/cascades/frontal-face.json
 *
 * The XML is 900 KB of tag soup that would have to be parsed at startup. The
 * output is the same numbers, flattened: every weak classifier carries its own
 * feature rectangles, so evaluating a stage is a walk over one array instead of
 * a lookup into another.
 *
 * Run once when the cascade is updated; the result is committed.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const [, , input, output] = process.argv;
if (!input || !output) {
  console.error('usage: convert-cascade.mjs <cascade.xml> <out.json>');
  process.exit(1);
}

const xml = readFileSync(input, 'utf8');

/**
 * Minimal reader for this one document shape — no XML library needed.
 *
 * Depth-aware, because `<_>` elements nest: a stage contains weak classifiers
 * which contain nodes, all using the same anonymous tag. Matching the first
 * closing tag would slice a stage off in the middle of its first child.
 */
function blocks(source, tag) {
  const open = `<${tag}>`;
  const close = `</${tag}>`;
  const out = [];
  let from = 0;

  for (;;) {
    const start = source.indexOf(open, from);
    if (start === -1) break;

    let depth = 1;
    let cursor = start + open.length;
    while (depth > 0) {
      const nextOpen = source.indexOf(open, cursor);
      const nextClose = source.indexOf(close, cursor);
      if (nextClose === -1) return out; // malformed; stop rather than guess
      if (nextOpen !== -1 && nextOpen < nextClose) {
        depth++;
        cursor = nextOpen + open.length;
      } else {
        depth--;
        cursor = nextClose + close.length;
      }
    }
    out.push(source.slice(start + open.length, cursor - close.length));
    from = cursor;
  }
  return out;
}
const one = (source, tag) => blocks(source, tag)[0] ?? '';
const numbers = (text) => (text.match(/-?[\d.]+(?:e[-+]?\d+)?/gi) ?? []).map(Number);

const width = Number(one(xml, 'width').trim());
const height = Number(one(xml, 'height').trim());

// Features: each is a list of weighted rectangles.
const featureBlock = one(xml, 'features');
const features = blocks(featureBlock, '_')
  .filter((b) => b.includes('<rects>'))
  .map((b) =>
    blocks(one(b, 'rects'), '_').map((r) => {
      const [x, y, w, h, weight] = numbers(r);
      return [x, y, w, h, weight];
    }),
  );

const stagesBlock = one(xml, 'stages');
const stages = blocks(stagesBlock, '_')
  .filter((b) => b.includes('<stageThreshold>'))
  .map((b) => {
    const threshold = Number(one(b, 'stageThreshold').trim());
    const weak = blocks(one(b, 'weakClassifiers'), '_')
      .filter((w) => w.includes('<internalNodes>'))
      .map((w) => {
        // internalNodes is "left right featureIndex threshold" for a stump.
        const [, , featureIndex, nodeThreshold] = numbers(one(w, 'internalNodes'));
        const [leftValue, rightValue] = numbers(one(w, 'leafValues'));
        return {
          rects: features[featureIndex],
          threshold: nodeThreshold,
          left: leftValue,
          right: rightValue,
        };
      });
    return { threshold, weak };
  });

const total = stages.reduce((sum, s) => sum + s.weak.length, 0);
if (!stages.length || !total) {
  console.error('Parsed no stages — the XML is not in the expected format.');
  process.exit(1);
}

mkdirSync(path.dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify({ width, height, stages }));

console.log(`window ${width}x${height}, ${stages.length} stages, ${total} weak classifiers`);
console.log(`${output}: ${(readFileSync(output).length / 1024).toFixed(0)} KB`);
