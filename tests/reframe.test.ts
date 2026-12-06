import { describe, expect, it } from 'vitest';
import {
  clampWindow,
  cropSizeFor,
  manualPlan,
  planReframe,
  reduceKeyframes,
  smoothPath,
  subjectCenter,
  windowAt,
} from '@/video/reframe';
import { buildCropExpression } from '@/video/render';
import { blur, detailMap, findBlobs, motionMap } from '@/video/saliency';
import type { DetectedFace } from '@/types';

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
