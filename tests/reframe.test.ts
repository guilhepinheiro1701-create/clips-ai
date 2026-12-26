import { describe, expect, it } from 'vitest';
import {
  applyShots,
  clampWindow,
  cropSizeFor,
  dropDetours,
  dropLoneDetections,
  faceGapCuts,
  framingCuts,
  isPlanStale,
  speakerTurnCuts,
  manualPlan,
  planReframe,
  reduceKeyframes,
  smoothPath,
  subjectCenter,
  wideAt,
  windowAt,
} from '@/video/reframe';
import { buildCropExpression } from '@/video/render';
import { cropKnots } from '@/video/render-expr';
import { snapToJumps } from '@/video/ffmpeg';
import { blur, detailMap, findBlobs, motionMap } from '@/video/saliency';
import type { DetectedFace, ReframePlan } from '@/types';

describe('cropSizeFor', () => {
  it('crops the sides of a wide source for 9:16', () => {
    const crop = cropSizeFor(1920, 1080, '9:16');
    expect(crop.height).toBe(1080);
    expect(crop.width).toBe(606); // 1080 * 9/16 = 607.5, floored to even
    expect(crop.width / crop.height).toBeCloseTo(9 / 16, 2);
  });

  it('crops top and bottom of a tall source for 16:9', () => {
    const crop = cropSizeFor(1080, 1920, '16:9');
    expect(crop.width).toBe(1080);
    expect(crop.height).toBe(606);
  });

  it('produces a square for 1:1', () => {
    const crop = cropSizeFor(1920, 1080, '1:1');
    expect(crop.width).toBe(crop.height);
    expect(crop.height).toBe(1080);
  });

  it('always returns even dimensions — H.264 requires it', () => {
    for (const [w, h] of [[1921, 1081], [1280, 719], [999, 555]] as const) {
      for (const aspect of ['9:16', '1:1', '16:9'] as const) {
        const crop = cropSizeFor(w, h, aspect);
        expect(crop.width % 2, `${w}x${h} ${aspect}`).toBe(0);
        expect(crop.height % 2, `${w}x${h} ${aspect}`).toBe(0);
      }
    }
  });

  it('is a no-op when the source already matches', () => {
    const crop = cropSizeFor(1080, 1920, '9:16');
    expect(crop.width).toBe(1080);
    expect(crop.height).toBe(1920);
  });
});

describe('clampWindow', () => {
  it('keeps the window inside the frame', () => {
    const { x, y } = clampWindow(0, 0, 600, 1080, 1920, 1080);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(y).toBeGreaterThanOrEqual(0);
  });

  it('never lets the window run past the right edge', () => {
    const { x } = clampWindow(5000, 540, 600, 1080, 1920, 1080);
    expect(x + 600).toBeLessThanOrEqual(1920);
  });

  it('centres correctly in the middle of the frame', () => {
    const { x } = clampWindow(960, 540, 600, 1080, 1920, 1080);
    expect(x).toBe(660);
  });
});

describe('subjectCenter', () => {
  const face = (over: Partial<DetectedFace>): DetectedFace => ({
    t: 0, x: 0.4, y: 0.3, w: 0.15, h: 0.2, confidence: 0.8, ...over,
  });

  it('returns null with no detections', () => {
    expect(subjectCenter([], 1920, 1080, 600)).toBeNull();
  });

  it('prefers the speaking face', () => {
    const center = subjectCenter(
      [face({ x: 0.05, speaking: false }), face({ x: 0.7, speaking: true })],
      1920, 1080, 300,
    );
    // The speaking face at x=0.7 is far right; the crop is too narrow to hold
    // both, so it must follow the speaker.
    expect(center!.x).toBeGreaterThan(1920 * 0.6);
  });

  it('frames both people when they fit inside the crop', () => {
    const center = subjectCenter(
      [face({ x: 0.35 }), face({ x: 0.5 })],
      1920, 1080, 900,
    );
    // Centroid of [0.35, 0.65] spans → roughly the frame centre.
    expect(center!.x).toBeGreaterThan(1920 * 0.4);
    expect(center!.x).toBeLessThan(1920 * 0.6);
  });

  it('applies headroom by sitting above the face centre', () => {
    const center = subjectCenter([face({ y: 0.4, h: 0.2 })], 1920, 1080, 600);
    expect(center!.y).toBeLessThan((0.4 + 0.1) * 1080);
  });
});

describe('smoothPath', () => {
  it('ignores movement inside the dead zone', () => {
    const raw = [
      { t: 0, x: 1000, y: 500 },
      { t: 1, x: 1010, y: 505 },
      { t: 2, x: 1005, y: 498 },
    ];
    const out = smoothPath(raw, { cropWidth: 600, cropHeight: 1080 });
    expect(out.every((p) => p.x === 1000)).toBe(true);
  });

  it('follows a sustained move', () => {
    const raw = Array.from({ length: 40 }, (_, i) => ({ t: i, x: 500 + i * 40, y: 500 }));
    const out = smoothPath(raw, { cropWidth: 600, cropHeight: 1080 });
    expect(out[out.length - 1].x).toBeGreaterThan(out[0].x + 500);
  });

  it('never overshoots the target', () => {
    const raw = [
      { t: 0, x: 0, y: 0 },
      { t: 1, x: 1000, y: 0 },
    ];
    const out = smoothPath(raw, { cropWidth: 600, cropHeight: 1080 });
    expect(out[1].x).toBeLessThanOrEqual(1000);
  });

  it('handles an empty path', () => {
    expect(smoothPath([], { cropWidth: 100, cropHeight: 100 })).toEqual([]);
  });
});

describe('reduceKeyframes', () => {
  it('reduces a straight line to its endpoints', () => {
    const path = Array.from({ length: 50 }, (_, i) => ({ t: i, x: i * 10, y: 0 }));
    const reduced = reduceKeyframes(path, 5);
    expect(reduced.length).toBe(2);
  });

  it('keeps the corner of a bend', () => {
    const path = [
      ...Array.from({ length: 10 }, (_, i) => ({ t: i, x: 0, y: 0 })),
      ...Array.from({ length: 10 }, (_, i) => ({ t: 10 + i, x: i * 50, y: 0 })),
    ];
    const reduced = reduceKeyframes(path, 5);
    expect(reduced.length).toBeGreaterThan(2);
    expect(reduced.some((p) => p.t === 10)).toBe(true);
  });

  it('respects the keyframe cap', () => {
    const path = Array.from({ length: 500 }, (_, i) => ({ t: i, x: Math.sin(i) * 500, y: 0 }));
    const reduced = reduceKeyframes(path, 1, 20);
    expect(reduced.length).toBeLessThanOrEqual(20);
  });

  it('always keeps the first and last frame', () => {
    const path = Array.from({ length: 100 }, (_, i) => ({ t: i, x: Math.sin(i / 3) * 400, y: 0 }));
    const reduced = reduceKeyframes(path, 2, 15);
    expect(reduced[0].t).toBe(0);
    expect(reduced[reduced.length - 1].t).toBe(99);
  });
});

describe('planReframe', () => {
  const base = {
    aspectRatio: '9:16' as const,
    sourceWidth: 1920,
    sourceHeight: 1080,
    start: 0,
    end: 30,
  };

  it('falls back to a static window with no detections', () => {
    const plan = planReframe({ ...base, detections: [] });
    expect(plan.strategy).toBe('center');
    expect(plan.keyframes).toHaveLength(1);
  });

  it('does not centre the crop — it applies headroom', () => {
    const plan = planReframe({ ...base, detections: [] });
    // A dead-centre crop would put y at (1080-1920*9/16)/2; ours sits higher.
    const centered = Math.round((1080 - plan.keyframes[0].h) / 2);
    expect(plan.keyframes[0].y).toBeLessThanOrEqual(centered);
  });

  it('tracks a moving subject with multiple keyframes', () => {
    const detections: DetectedFace[] = Array.from({ length: 60 }, (_, i) => ({
      t: i / 2,
      x: 0.1 + (i / 60) * 0.7,
      y: 0.3,
      w: 0.12,
      h: 0.2,
      confidence: 0.9,
      speaking: true,
    }));
    const plan = planReframe({ ...base, detections });
    expect(plan.strategy).toBe('speaker-tracking');
    expect(plan.keyframes.length).toBeGreaterThan(1);
    expect(plan.keyframes[plan.keyframes.length - 1].x).toBeGreaterThan(plan.keyframes[0].x);
  });

  it('keeps every keyframe inside the source frame', () => {
    const detections: DetectedFace[] = Array.from({ length: 30 }, (_, i) => ({
      t: i, x: i % 2 === 0 ? 0 : 0.95, y: 0.1, w: 0.1, h: 0.1, confidence: 1,
    }));
    const plan = planReframe({ ...base, detections });
    for (const kf of plan.keyframes) {
      expect(kf.x).toBeGreaterThanOrEqual(0);
      expect(kf.y).toBeGreaterThanOrEqual(0);
      expect(kf.x + kf.w).toBeLessThanOrEqual(1920);
      expect(kf.y + kf.h).toBeLessThanOrEqual(1080);
    }
  });

  it('needs no crop when the source already matches the target', () => {
    const plan = planReframe({
      ...base,
      sourceWidth: 1080,
      sourceHeight: 1920,
      detections: [{ t: 0, x: 0.1, y: 0.1, w: 0.1, h: 0.1, confidence: 1 }],
    });
    expect(plan.strategy).toBe('center');
    expect(plan.keyframes[0].w).toBe(1080);
  });
});

describe('windowAt', () => {
  const plan = manualPlan(1920, 1080, '9:16', 0.5, 0.5);

  it('returns the single keyframe for a static plan', () => {
    expect(windowAt(plan, 0).x).toBe(plan.keyframes[0].x);
    expect(windowAt(plan, 100).x).toBe(plan.keyframes[0].x);
  });

  it('interpolates between keyframes', () => {
    const animated = {
      ...plan,
      keyframes: [
        { t: 0, x: 0, y: 0, w: 606, h: 1080 },
        { t: 10, x: 1000, y: 0, w: 606, h: 1080 },
      ],
    };
    const mid = windowAt(animated, 5);
    expect(mid.x).toBeGreaterThan(0);
    expect(mid.x).toBeLessThan(1000);
    // Smoothstep is symmetric, so the midpoint is exactly halfway.
    expect(mid.x).toBe(500);
  });

  it('clamps outside the keyframe range', () => {
    const animated = {
      ...plan,
      keyframes: [
        { t: 5, x: 100, y: 0, w: 606, h: 1080 },
        { t: 10, x: 200, y: 0, w: 606, h: 1080 },
      ],
    };
    expect(windowAt(animated, 0).x).toBe(100);
    expect(windowAt(animated, 99).x).toBe(200);
  });
});

describe('buildCropExpression', () => {
  it('emits a constant for a single keyframe', () => {
    expect(buildCropExpression([{ t: 0, v: 42 }])).toBe('42');
  });

  it('emits a nested conditional chain for a path', () => {
    const expr = buildCropExpression([
      { t: 0, v: 0 },
      { t: 1, v: 100 },
      { t: 2, v: 200 },
    ]);
    expect(expr).toContain('if(lt(t,');
    expect(expr).toContain('100');
    expect(expr).toContain('200');
    // Balanced parentheses, or ffmpeg rejects the filter outright.
    const open = (expr.match(/\(/g) ?? []).length;
    const close = (expr.match(/\)/g) ?? []).length;
    expect(open).toBe(close);
  });

  it('contains no characters that would break the filter graph', () => {
    const expr = buildCropExpression([
      { t: 0, v: 0 },
      { t: 1.5, v: 33.333 },
    ]);
    expect(expr).not.toMatch(/['";\[\]]/);
  });

  it('handles an empty keyframe list', () => {
    expect(buildCropExpression([])).toBe('0');
  });

  it('skips zero-length spans without emitting a divide by zero', () => {
    const expr = buildCropExpression([
      { t: 0, v: 0 },
      { t: 0, v: 100 },
      { t: 1, v: 200 },
    ]);
    expect(expr).not.toContain('/0)');
  });
});

describe('cropKnots', () => {
  const crop = { w: 606, h: 1080, y: 0 };
  // A hold, a cut at 105 s, a slow move, over a clip of 100-190 s.
  const plan: ReframePlan = {
    aspectRatio: '9:16', sourceWidth: 1920, sourceHeight: 1080, strategy: 'face-tracking',
    keyframes: [{ t: 100, x: 100, ...crop }, { t: 104.999, x: 100, ...crop }, { t: 105, x: 900, ...crop }, { t: 120, x: 1100, ...crop }],
  };
  const times = plan.keyframes.map((k) => k.t);
  /** What ffmpeg would make of the knots. */
  const at = (knots: Array<{ t: number; v: number }>, t: number) =>
    new Function('t', `const lt=(a,b)=>a<b?1:0; return ${buildCropExpression(knots).replace(/\bif\(/g, 'pick(').replace(/\+-/g, '-')}`.replace('return', 'const pick=(c,a,b)=>c?a:b; return'))(t) as number;

  it('jumps on the frame of a cut, however long the clip is', () => {
    const knots = cropKnots(times, { start: 100, duration: 90, outDuration: 90, removed: [], fps: 30 }, (t) => windowAt(plan, t).x);
    expect(at(knots, 5 - 1 / 30)).toBe(100);
    expect(at(knots, 5)).toBeCloseTo(900, 0);
    for (const t of [0, 2, 8, 12, 19, 60]) expect(Math.abs(at(knots, t) - windowAt(plan, 100 + t).x)).toBeLessThan(3);
  });

  it('jumps where a removed pause joins two stretches', () => {
    const removed = [{ start: 4, end: 14 }];
    const knots = cropKnots(times, { start: 100, duration: 90, outDuration: 80, removed, fps: 30 }, (t) => windowAt(plan, t).x);
    expect(at(knots, 4 - 1 / 30)).toBe(100);
    expect(at(knots, 4)).toBeCloseTo(windowAt(plan, 114).x, -1);
    expect(knots.every((k, i) => !i || k.t > knots[i - 1].t)).toBe(true);
  });
});

describe('snapToJumps', () => {
  it('takes the strongest jump within reach and leaves the rest alone', () => {
    const jumps = [{ t: 9.77, score: 0.6 }, { t: 9.7, score: 0.12 }, { t: 30, score: 0.9 }];
    expect(snapToJumps([9.75, 20], jumps, 0.15)).toEqual([9.77, 20]);
  });
});

describe('saliency maps', () => {
  const W = 16;
  const H = 16;

  function frameWithBlob(cx: number, cy: number, value = 255): Uint8Array {
    const f = new Uint8Array(W * H).fill(20);
    for (let y = cy - 2; y <= cy + 2; y++) {
      for (let x = cx - 2; x <= cx + 2; x++) {
        if (x >= 0 && x < W && y >= 0 && y < H) f[y * W + x] = value;
      }
    }
    return f;
  }

  it('detailMap peaks at edges, not flat regions', () => {
    const frame = frameWithBlob(8, 8);
    const detail = detailMap(frame, W, H);
    // The blob's edge has gradient; its flat interior does not.
    expect(detail[8 * W + 6]).toBeGreaterThan(detail[8 * W + 8]);
  });

  it('motionMap is zero without a previous frame', () => {
    const map = motionMap(frameWithBlob(8, 8), null, W, H);
    expect(map.every((v) => v === 0)).toBe(true);
  });

  it('motionMap highlights what changed', () => {
    const a = frameWithBlob(4, 8);
    const b = frameWithBlob(12, 8);
    const map = motionMap(b, a, W, H);
    expect(map[8 * W + 12]).toBeGreaterThan(0);
    expect(map[0]).toBe(0);
  });

  it('blur spreads energy without changing its total sign', () => {
    const map = new Float32Array(W * H);
    map[8 * W + 8] = 100;
    const blurred = blur(map, W, H, 2);
    expect(blurred[8 * W + 8]).toBeLessThan(100);
    expect(blurred[8 * W + 9]).toBeGreaterThan(0);
  });

  it('findBlobs locates a single bright region', () => {
    const energy = new Float32Array(W * H);
    for (let y = 6; y <= 10; y++) for (let x = 10; x <= 14; x++) energy[y * W + x] = 100;
    const blobs = findBlobs(energy, W, H, 2);
    expect(blobs.length).toBeGreaterThanOrEqual(1);
    expect(blobs[0].x + blobs[0].w / 2).toBeGreaterThan(0.5);
  });

  it('findBlobs returns nothing for a flat map', () => {
    expect(findBlobs(new Float32Array(W * H), W, H)).toEqual([]);
  });
});

describe('planReframe at a wide table', () => {
  // Three people across a 1920px frame; a 9:16 crop is 606px wide and fits one.
  const seats = [0.12, 0.45, 0.78];
  const table = (from: number, to: number, bigger: (t: number) => number): DetectedFace[] => {
    const out: DetectedFace[] = [];
    for (let t = from; t < to; t += 0.5) {
      seats.forEach((x, i) => {
        // Sizes wobble so the biggest face changes from sample to sample, as
        // detector boxes do at a table.
        const size = i === bigger(t) ? 0.105 : 0.1;
        out.push({ t, x, y: 0.3, w: size, h: size * 1.6, confidence: 0.9 });
      });
    }
    return out;
  };
  const base = { aspectRatio: '9:16' as const, sourceWidth: 1920, sourceHeight: 1080, start: 0, end: 10 };

  it('holds one person instead of drifting across the table', () => {
    const detections = table(0, 10, (t) => Math.floor(t * 2) % 3);
    const plan = planReframe({ ...base, detections });
    const xs = plan.keyframes.map((k) => k.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(40);
    const centre = xs[0] + 303;
    expect(seats.some((s) => Math.abs((s + 0.05) * 1920 - centre) < 60)).toBe(true);
  });

  it('jumps at a scene cut instead of panning across it', () => {
    const left: DetectedFace[] = [];
    const right: DetectedFace[] = [];
    for (let t = 0; t < 5; t += 0.5) left.push({ t, x: 0.1, y: 0.3, w: 0.1, h: 0.16, confidence: 0.9 });
    for (let t = 5; t < 10; t += 0.5) right.push({ t, x: 0.8, y: 0.3, w: 0.1, h: 0.16, confidence: 0.9 });
    const plan = planReframe({ ...base, detections: [...left, ...right], sceneCuts: [5] });
    expect(windowAt(plan, 4.9).x).toBeLessThan(400);
    expect(windowAt(plan, 5.05).x).toBeGreaterThan(1200);
  });
});

describe('isPlanStale', () => {
  const kf = (t: number) => ({ t, x: 0, y: 0, w: 608, h: 1080 });
  const plan = (strategy: ReframePlan['strategy'], range?: { start: number; end: number }): ReframePlan => ({
    aspectRatio: '9:16',
    sourceWidth: 1920,
    sourceHeight: 1080,
    strategy,
    keyframes: [kf(10), kf(20)],
    ...(range ? { range } : {}),
  });

  it('flags an automatic plan when the clip was extended past it', () => {
    expect(isPlanStale(plan('face-tracking', { start: 10, end: 20 }), 5, 20)).toBe(true);
    expect(isPlanStale(plan('face-tracking', { start: 10, end: 20 }), 10, 26)).toBe(true);
  });

  it('keeps a plan that still covers the clip', () => {
    expect(isPlanStale(plan('face-tracking', { start: 10, end: 20 }), 12, 19)).toBe(false);
    expect(isPlanStale(plan('speaker-tracking', { start: 10, end: 20 }), 9.8, 20.2)).toBe(false);
  });

  it('never re-plans a manual crop', () => {
    expect(isPlanStale(plan('manual'), 0, 100)).toBe(false);
  });

  it('falls back to the keyframe span on plans saved without a range', () => {
    expect(isPlanStale(plan('face-tracking'), 10, 20)).toBe(false);
    expect(isPlanStale(plan('face-tracking'), 3, 20)).toBe(true);
  });

  it('records the planned range', () => {
    const p = planReframe({ aspectRatio: '9:16', sourceWidth: 1920, sourceHeight: 1080, detections: [], start: 4, end: 9 });
    expect(p.range).toEqual({ start: 4, end: 9 });
    expect(isPlanStale(p, 4, 9)).toBe(false);
  });
});

describe('cutting to whoever speaks', () => {
  // Two people far apart (they do not fit in one 9:16 crop), sampled at 2 fps.
  // `talker(t)` says who is talking at t: 0 = left, 1 = right, null = nobody.
  const conversation = (seconds: number, talker: (t: number) => 0 | 1 | null): DetectedFace[] => {
    const out: DetectedFace[] = [];
    for (let i = 0; i <= seconds * 2; i++) {
      const t = i / 2;
      const who = talker(t);
      out.push({ t, x: 0.1, y: 0.3, w: 0.1, h: 0.18, confidence: 0.9, speaking: who === 0 });
      out.push({ t, x: 0.8, y: 0.3, w: 0.1, h: 0.18, confidence: 0.9, speaking: who === 1 });
    }
    return out;
  };

  it('cuts when the other person takes over', () => {
    const faces = conversation(12, (t) => (t < 6 ? 0 : 1));
    const cuts = speakerTurnCuts(faces, 0, 12);
    expect(cuts).toHaveLength(1);
    expect(cuts[0]).toBeGreaterThan(5);
    expect(cuts[0]).toBeLessThan(6.1);
  });

  it('ignores a short interjection', () => {
    const faces = conversation(12, (t) => (t >= 5 && t < 6 ? 1 : 0));
    expect(speakerTurnCuts(faces, 0, 12)).toEqual([]);
  });

  it('frames the speaker in the middle and cuts to the other one', () => {
    const faces = conversation(12, (t) => (t < 6 ? 0 : 1));
    const plan = planReframe({ aspectRatio: '9:16', sourceWidth: 1920, sourceHeight: 1080, detections: faces, start: 0, end: 12 });
    const centreAt = (t: number) => {
      const w = windowAt(plan, t);
      return w.x + w.w / 2;
    };
    // Left face centre is 0.15 * 1920 = 288, clamped by the frame edge; right is 0.85 * 1920 = 1632.
    expect(centreAt(2)).toBeLessThan(700);
    expect(centreAt(10)).toBeGreaterThan(1300);
    // A cut, not a pan: half a second after the cut the crop is already there.
    const cut = speakerTurnCuts(faces, 0, 12)[0];
    expect(centreAt(cut + 0.5)).toBeGreaterThan(1300);
  });
});

describe('framingCuts: a zoom on one person is a new shot', () => {
  const face = (over: Partial<DetectedFace>): DetectedFace => ({
    t: 0, x: 0.4, y: 0.3, w: 0.08, h: 0.15, confidence: 0.8, ...over,
  });
  // A wide shot of three people for 6 s, then a push-in on the one in the
  // middle: one big face, at the centre of the source.
  const zoomed: DetectedFace[] = [];
  for (let t = 0; t < 12; t += 0.5) {
    if (t < 6) {
      zoomed.push(face({ t, x: 0.05, speaking: true }), face({ t, x: 0.46 }), face({ t, x: 0.8 }));
    } else {
      zoomed.push(face({ t, x: 0.4, w: 0.2, h: 0.4 }));
    }
  }

  it('finds the cut where the largest face jumps in size', () => {
    expect(framingCuts(zoomed, 0, 12)).toEqual([5.75]);
  });

  it('ignores the small changes of someone leaning in', () => {
    const leaning = zoomed.map((f) => (f.t >= 6 ? { ...f, w: 0.1, h: 0.2 } : f));
    expect(framingCuts(leaning, 0, 12)).toEqual([]);
  });

  it('frames the zoomed face after the push-in instead of holding the wide shot', () => {
    const plan = planReframe({ aspectRatio: '9:16', sourceWidth: 1920, sourceHeight: 1080, detections: zoomed, start: 0, end: 12 });
    const k = windowAt(plan, 9);
    const centre = k.x + k.w / 2;
    expect(centre).toBeGreaterThan(1920 * 0.4);
    expect(centre).toBeLessThan(1920 * 0.6);
  });
});

describe('long stretches without a face', () => {
  const face = (over: Partial<DetectedFace>): DetectedFace => ({
    t: 0, x: 0.05, y: 0.3, w: 0.08, h: 0.15, confidence: 0.8, ...over,
  });
  // A face on the left for 3 s, then 8 s the detector cannot read (a close-up
  // in the middle), then the face again.
  const faces: DetectedFace[] = [];
  for (let t = 0; t <= 3; t += 0.5) faces.push(face({ t }));
  for (let t = 11; t <= 14; t += 0.5) faces.push(face({ t }));
  const plan = (detections: DetectedFace[], sceneCuts: number[] = []) =>
    planReframe({ aspectRatio: '9:16', sourceWidth: 1920, sourceHeight: 1080, detections, start: 0, end: 14, sceneCuts });
  const centreAt = (p: ReframePlan, t: number) => { const k = windowAt(p, t); return k.x + k.w / 2; };

  it('cuts around the gap', () => {
    expect(faceGapCuts(faces, 0, 14)).toEqual([3.75, 10.75]);
  });

  it('frames the middle during the gap instead of holding the last face', () => {
    const p = plan(faces);
    expect(centreAt(p, 1)).toBeLessThan(500);
    expect(centreAt(p, 7)).toBeCloseTo(960, -1);
    expect(centreAt(p, 13)).toBeLessThan(500);
  });

  it('still frames the middle when scene cuts chop the gap into short shots', () => {
    const p = plan(faces, [5, 6.5, 8]);
    for (const t of [5.5, 7, 9]) expect(centreAt(p, t)).toBeCloseTo(960, -1);
  });

  it('drops a face seen once and never near there again, keeps a steady one', () => {
    const lone = face({ t: 7, x: 0.8 });
    const kept = dropLoneDetections([...faces, lone]);
    expect(kept).not.toContain(lone);
    expect(kept).toHaveLength(faces.length);
  });
});

describe('a false face beside the real one', () => {
  const at = (t: number, x: number): DetectedFace => ({ t, x, y: 0.3, w: 0.1, h: 0.18, confidence: 0.8 });
  const plan = (detections: DetectedFace[]) =>
    planReframe({ aspectRatio: '9:16', sourceWidth: 1920, sourceHeight: 1080, detections, start: 0, end: 20 });
  const centres = (p: ReframePlan) => Array.from({ length: 41 }, (_, i) => { const k = windowAt(p, i / 2); return k.x + k.w / 2; });
  const times = Array.from({ length: 41 }, (_, i) => i / 2);

  it('holds the person while a microphone is taken for a face for two seconds', () => {
    const seen = centres(plan(times.map((t) => at(t, t >= 15 && t <= 17 ? 0.75 : 0.4))));
    for (const c of seen) expect(Math.abs(c - 0.45 * 1920)).toBeLessThan(20);
  });

  it('does the same when it happens as the clip begins or ends', () => {
    for (const wrong of [(t: number) => t < 2, (t: number) => t > 18]) {
      const seen = centres(plan(times.map((t) => at(t, wrong(t) ? 0.75 : 0.4))));
      for (const c of seen) expect(Math.abs(c - 0.45 * 1920)).toBeLessThan(20);
    }
  });

  it('still goes with somebody who moves over and stays', () => {
    const seen = centres(plan(times.map((t) => at(t, t >= 10 ? 0.75 : 0.4))));
    expect(seen[seen.length - 1]).toBeGreaterThan(0.7 * 1920);
  });

  it('still follows somebody who walks across and back', () => {
    const path = times.map((t) => ({ t, x: 960 + 700 * Math.sin((t / 20) * Math.PI * 2) }));
    expect(dropDetours(path, 1920)).toEqual(path);
  });
});

describe('applyShots', () => {
  const base = manualPlan(1920, 1080, '9:16', 0.2, 0.44, 100);

  it('holds a chosen centre for the stretch only, with a cut at each end', () => {
    const plan = applyShots(base, [{ start: 105, end: 110, view: 'closed', centerX: 0.8 }]);
    const home = windowAt(base, 100).x;
    expect(windowAt(plan, 104.9).x).toBe(home);
    expect(windowAt(plan, 105).x).toBe(Math.round(0.8 * 1920 - 303));
    expect(windowAt(plan, 109.9).x).toBe(windowAt(plan, 105).x);
    expect(windowAt(plan, 110).x).toBe(home);
    const times = plan.keyframes.map((k) => k.t);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(isPlanStale(plan, 100, 200)).toBe(false);
  });

  it('opens, joins and closes wide stretches', () => {
    const open = applyShots(base, [
      { start: 100, end: 104, view: 'wide' },
      { start: 104, end: 109, view: 'wide' },
    ]);
    expect(open.wide).toEqual([{ start: 100, end: 109 }]);
    const closed = applyShots(open, [{ start: 102, end: 105, view: 'closed' }]);
    expect(closed.wide).toEqual([{ start: 100, end: 102 }, { start: 105, end: 109 }]);
    expect(wideAt(closed, 103)).toBeNull();
    expect(wideAt(closed, 106)).not.toBeNull();
    expect(applyShots(closed, [{ start: 100, end: 109, view: 'closed' }]).wide).toBeUndefined();
  });
});
