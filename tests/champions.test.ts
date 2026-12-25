/** The style of the clips that win reaches every AI that finds, judges, names or cuts clips. */
import { describe, expect, it } from 'vitest';
import { CHAMPION_EDIT, CHAMPION_MOMENTS, CHAMPION_POSTS, CHAMPION_TITLES } from '@/ai/champions';
import { discoverySystemPrompt } from '@/ai/discovery';
import { ANALYZE_SYSTEM_PROMPT, METADATA_SYSTEM_PROMPT } from '@/ai/providers/prompts';
import { rankSystemPrompt } from '@/ai/rank';
import { judgeSystemPrompt } from '@/ai/stream-judge';
import { titlesSystemPrompt } from '@/ai/titles';
import { EDITING_GUIDE } from '@/services/mcp';
import { DEFAULT_PROCESSING_OPTIONS, DURATION_PRESETS } from '@/types';
import { vodBounds } from '@/vod/state';

describe('the winning style', () => {
  it('is in the prompts for short clips, and not in the one for long videos', () => {
    for (const p of [discoverySystemPrompt({ minSec: 15, maxSec: 45, perChunk: 4, focus: 'auto' }), judgeSystemPrompt({ minSec: 15, maxSec: 45, mode: 'shorts' }), rankSystemPrompt('shorts'), ANALYZE_SYSTEM_PROMPT(['hook'])]) expect(p).toContain(CHAMPION_MOMENTS);
    for (const p of [judgeSystemPrompt({ minSec: 15, maxSec: 45, mode: 'shorts' }), ANALYZE_SYSTEM_PROMPT(['hook']), METADATA_SYSTEM_PROMPT]) expect(p).toContain(CHAMPION_TITLES);
    for (const p of [titlesSystemPrompt(), judgeSystemPrompt({ minSec: 15, maxSec: 45, mode: 'shorts' }), ANALYZE_SYSTEM_PROMPT(['hook']), METADATA_SYSTEM_PROMPT]) expect(p).toContain(CHAMPION_POSTS);
    expect(judgeSystemPrompt({ minSec: 600, maxSec: 1800, mode: 'long' })).not.toContain(CHAMPION_MOMENTS);
    expect(rankSystemPrompt('long')).not.toContain(CHAMPION_MOMENTS);
    expect(EDITING_GUIDE).toContain(CHAMPION_EDIT);
  });
  it('is what a new project starts with', () => {
    const o = DEFAULT_PROCESSING_OPTIONS;
    expect([o.minDurationSec, o.maxDurationSec, o.headline]).toEqual([DURATION_PRESETS[o.durationPreset].min, DURATION_PRESETS[o.durationPreset].max, true]);
  });
  it("lets a learning preset's own seconds reach a live", () => {
    const o = { ...DEFAULT_PROCESSING_OPTIONS, learningPreset: 'p', minDurationSec: 12, maxDurationSec: 40 };
    expect(vodBounds('shorts', o)).toMatchObject({ minSec: 12, maxSec: 40 });
    expect(vodBounds('shorts', { ...o, learningPreset: null })).toMatchObject({ minSec: 12, maxSec: 45 });
  });
});
