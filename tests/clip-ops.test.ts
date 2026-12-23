/** What edit_clip can do to a clip, and how it says no. */
import { describe, expect, it } from 'vitest';
import { applyOperations, OPERATIONS, planBroll, type EditContext } from '@/lib/design/ops';
import { brollSchema, EMPTY_DESIGN, shiftDesign, textLayerSchema } from '@/lib/design/schema';
import { mergeEditorState } from '@/lib/editor-state';

const MEDIA: Record<string, NonNullable<Awaited<ReturnType<EditContext['media']>>>> = {
  goals: { kind: 'video', width: 1920, height: 1080, durationSec: 20, hasAudio: true, shots: [5, 11], name: 'Goals' },
  photo: { kind: 'image', width: 800, height: 800, durationSec: 0, hasAudio: false, name: 'Photo' },
  song: { kind: 'audio', width: 0, height: 0, durationSec: 60, hasAudio: true, name: 'Song' },
};

const context = (over: Partial<EditContext> = {}): EditContext => ({
  clip: { start: 100, end: 130, aspectRatio: '9:16' },
  state: {} as EditContext['state'],
  design: structuredClone(EMPTY_DESIGN),
  captionStyle: null,
  rebuildCaptions: false,
  media: async (id) => MEDIA[id] ?? null,
  captionPreset: () => null,
  findPauses: async () => [{ start: 110, end: 111 }],
  otherClip: async () => ({ state: {} as EditContext['state'], design: EMPTY_DESIGN, captionStyle: null }),
  ...over,
});
const run = async (operations: Array<Record<string, unknown>>, c = context()) => {
  await applyOperations(c, operations);
  return c;
};

describe('edit_clip operations', () => {
  it('builds a speaker-over-footage clip', async () => {
    const c = await run([
      { op: 'set_layout', kind: 'react' },
      { op: 'set_title', text: 'Is he the *best*?' },
      { op: 'auto_broll', media_ids: ['goals', 'photo'], every: 4 },
      { op: 'add_text', text: 'GOAL', start: 3, end: 5, in: { type: 'pop', sec: 0.2 } },
      { op: 'set_music', media_id: 'song', volume: 0.2 },
      { op: 'add_sound', sfx: 'whoosh', start: 3 },
    ]);
    expect(c.state.layout).toMatchObject({ kind: 'react', position: 'top' });
    expect(c.design.layers.map((l) => l.id)).toEqual(['headline', 'text1']);
    expect(c.design.broll[0]!.start).toBe(0);
    expect(c.design.broll.at(-1)!.end).toBe(30);
    expect(c.state.audio?.music).toMatchObject({ trackId: 'song', volume: 0.2 });
    expect(c.design.sounds).toHaveLength(1);
  });

  it('changes the title without losing what was set on it', async () => {
    const c = await run([{ op: 'set_title', text: 'One', style: { size: 90 } }, { op: 'set_title', text: 'Two' }, { op: 'set_title', y: 0.8 }]);
    expect(c.design.layers).toEqual([expect.objectContaining({ id: 'headline', text: 'Two', y: 0.8, anchor: null, style: expect.objectContaining({ size: 90 }) })]);
    expect((await run([{ op: 'set_title', text: null }], c)).design.layers).toEqual([]);
  });

  it('cuts in clip seconds and puts back', async () => {
    const c = await run([{ op: 'cut', start: 5, end: 7 }, { op: 'cut', start: 6, end: 8 }]);
    expect(c.state.pauses).toMatchObject({ enabled: true, ranges: [{ start: 105, end: 108 }] });
    await run([{ op: 'uncut', start: 6, end: 7 }], c);
    expect(c.state.pauses!.ranges).toEqual([{ start: 105, end: 106 }, { start: 107, end: 108 }]);
    await run([{ op: 'uncut' }], c);
    expect(c.state.pauses!.enabled).toBe(false);
  });

  it.each([
    [{ op: 'explode' }, /there is no "explode"\. Operations: set_title/],
    [{ op: 'add_text', text: 'a', colour: 'red' }, /unknown field "colour"/],
    [{ op: 'add_text', text: 'a', start: 40 }, /past the clip's end \(30 s\)/],
    [{ op: 'add_image', media_id: 'nope' }, /no ready media "nope"/],
    [{ op: 'add_image', media_id: 'song' }, /has no picture/],
    [{ op: 'add_video', media_id: 'goals', from: 25 }, /past the end of that video \(20 s\)/],
    [{ op: 'set_music', media_id: 'photo' }, /has no sound/],
    [{ op: 'update_layer', id: 'x', text: 'a' }, /there is no layer "x" \(there are none\)/],
    [{ op: 'add_svg', svg: '<svg viewBox="0 0 1 1"><script/></svg>' }, /Scripts/],
    [{ op: 'set_layout', kind: 'split' }, /no webcam was found/],
  ])('says what is wrong with %j', async (operation, message) => {
    await expect(run([{ op: 'set_speed', speed: 1.1 }, operation])).rejects.toThrow(message);
    await expect(run([{ op: 'set_speed', speed: 1.1 }, operation])).rejects.toThrow(/operation 2/);
  });

  it('keeps panels to tall clips, and documents every operation', async () => {
    await expect(run([{ op: 'set_layout', kind: 'react' }], context({ clip: { start: 0, end: 20, aspectRatio: '16:9' } }))).rejects.toThrow(/9:16/);
    expect(Object.values(OPERATIONS).every((o) => o.help.length > 0)).toBe(true);
  });
});

describe('planBroll', () => {
  it('covers the stretch without gaps, one shot of the footage per piece', () => {
    const plan = planBroll([{ id: 'goals', info: MEDIA.goals! }], { start: 0, end: 30, every: 4 });
    plan.forEach((p, i) => expect(p.start).toBeCloseTo(i ? plan[i - 1]!.end! : 0, 2));
    expect(plan.at(-1)!.end).toBe(30);
    // No piece runs across one of the footage's own cuts.
    for (const p of plan) for (const cut of [5, 11]) expect(p.from < cut && p.from + (p.end! - p.start) > cut + 0.01).toBe(false);
  });
});

describe('a design and a trim', () => {
  it('keeps footage on its moment and the title on the first frame, both ways', () => {
    const d = {
      ...structuredClone(EMPTY_DESIGN),
      layers: [textLayerSchema.parse({ id: 't', kind: 'text', text: 'T' })],
      broll: [
        brollSchema.parse({ id: 'b1', mediaId: 'm', start: 0, end: 4, from: 10 }),
        brollSchema.parse({ id: 'b2', mediaId: 'm', start: 4, end: 8, from: 30 }),
      ],
    };
    const later = shiftDesign(d, 5, 25);
    expect(later.layers[0]!.start).toBe(0);
    expect(later.broll).toEqual([expect.objectContaining({ id: 'b2', start: 0, end: 3, from: 31 })]);
    const earlier = shiftDesign(d, -2, 32);
    expect(earlier.layers[0]!.start).toBe(0);
    expect(earlier.broll[0]).toMatchObject({ start: 0, end: 6, from: 8 });
    expect(earlier.broll[1]).toMatchObject({ start: 6, end: 10, from: 30 });
  });

  const design = { ...structuredClone(EMPTY_DESIGN), layers: [textLayerSchema.parse({ id: 'a', kind: 'text', text: 'A', start: 10, end: 12 })] };
  const timing = { oldStart: 100, newStart: 104, newEnd: 130 };

  it('moves a stored one with the clip, and leaves one sent with the trim', () => {
    const stored = mergeEditorState({ design } as never, undefined, timing);
    expect(stored.design!.layers[0]).toMatchObject({ start: 6, end: 8 });
    const sent = mergeEditorState({ design } as never, { design: shiftDesign(design, 4, 26) } as never, timing);
    expect(sent.design!.layers[0]).toMatchObject({ start: 6, end: 8 });
  });
});
