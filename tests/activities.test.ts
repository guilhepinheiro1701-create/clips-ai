import { describe, expect, it } from 'vitest';
import { activityAt, describeMap, kindFromTags, kindFromTitle, mapActivities } from '@/vod/activities';

describe('activity map of a live', () => {
  it('reads opening > react > game > game > closing from edges and dead air', () => {
    const H = 3600;
    const activities = mapActivities({
      durationSec: 4 * H,
      // opening ends at 5 min, react until 1h, CS2 until 2h30, Fortnite until 3h55
      edges: [300, H, 2.5 * H, 4 * H - 300],
      dead: [{ start: 0, end: 240 }, { start: 4 * H - 200, end: 4 * H }],
      chapters: [
        { start: 300, end: H, title: 'Just Chatting' },
        { start: H, end: 2.5 * H, title: 'Counter-Strike 2' },
        { start: 2.5 * H, end: 4 * H - 300, title: 'Fortnite' },
      ],
    });
    expect(activities.map((a) => a.kind)).toEqual(['opening', 'chatting', 'game', 'game', 'closing']);
    expect(activities.map((a) => a.name)).toEqual(['Opening', 'Just Chatting', 'Counter-Strike 2', 'Fortnite', 'Closing']);
    expect(describeMap(activities)).toContain('Counter-Strike 2 (1:00–2:30)');
    expect(activityAt(activities, 1.5 * H)?.name).toBe('Counter-Strike 2');
  });

  it('marks long dead air in the middle as a break and merges same-name neighbours', () => {
    const activities = mapActivities({
      durationSec: 7200,
      edges: [],
      dead: [{ start: 3000, end: 3300 }],
      chapters: [{ start: 0, end: 7200, title: 'Minecraft' }],
    });
    expect(activities.map((a) => a.kind)).toEqual(['game', 'break', 'game']);
    expect(activities[1]).toMatchObject({ start: 3000, end: 3300 });
  });

  it('names stretches without chapters from what the AI saw', () => {
    const tags = Array.from({ length: 10 }, (_, i) => ({ t: 1000 + i * 60, tag: 'youtube video player' }));
    const activities = mapActivities({ durationSec: 7200, edges: [900, 2000], dead: [], chapters: [], tags });
    expect(activities[1]).toMatchObject({ kind: 'react', source: 'watch' });
  });

  it('does not invent an opening or closing for a live that starts and ends in a game', () => {
    // No still screen at either edge: straight into a match, ends mid-match.
    const activities = mapActivities({
      durationSec: 3 * 3600,
      edges: [600, 2 * 3600, 3 * 3600 - 400],
      dead: [],
      chapters: [],
      tags: [
        ...Array.from({ length: 8 }, (_, i) => ({ t: 30 + i * 60, tag: 'scoreboard, kill feed' })),
        ...Array.from({ length: 6 }, (_, i) => ({ t: 3 * 3600 - 390 + i * 60, tag: 'match hud, enemy' })),
      ],
    });
    expect(activities[0].kind).toBe('game');
    expect(activities[activities.length - 1].kind).toBe('game');
    expect(activities.some((a) => a.kind === 'opening' || a.kind === 'closing')).toBe(false);
  });

  it('reads a "starting soon" screen the AI saw as the opening, wherever the dead air is', () => {
    const tags = Array.from({ length: 5 }, (_, i) => ({ t: 20 + i * 60, tag: 'starting soon screen' }));
    const activities = mapActivities({ durationSec: 7200, edges: [400], dead: [], chapters: [], tags });
    expect(activities[0]).toMatchObject({ kind: 'opening', source: 'watch' });
  });

  it('classifies titles and tags', () => {
    expect(kindFromTitle('Just Chatting').kind).toBe('chatting');
    expect(kindFromTitle('Valorant')).toEqual({ kind: 'game', name: 'Valorant' });
    expect(kindFromTags(['scoreboard', 'kill feed', 'round won'])?.kind).toBe('game');
    expect(kindFromTags(['a'])).toBeNull();
  });
});
