import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({ prisma: {} }));

const { parsePushUrl } = await import('@/services/push');
const { streak, localDay } = await import('@/social/progress');

describe('parsePushUrl', () => {
  it('splits an ntfy topic URL', () => {
    expect(parsePushUrl('https://ntfy.sh/clipforge-abc123')).toEqual({ server: 'https://ntfy.sh', topic: 'clipforge-abc123' });
    expect(parsePushUrl(' http://192.168.0.5:8080/my_topic ')).toEqual({ server: 'http://192.168.0.5:8080', topic: 'my_topic' });
  });

  it('refuses anything that is not one topic on http(s)', () => {
    for (const bad of ['ntfy.sh/x', 'ftp://ntfy.sh/x', 'https://ntfy.sh/', 'https://ntfy.sh/a/b', 'https://u:p@ntfy.sh/x', 'https://ntfy.sh/x?auth=1', 'https://ntfy.sh/a b']) {
      expect(parsePushUrl(bad)).toBeNull();
    }
  });
});

describe('streak', () => {
  const day = (iso: string) => localDay(new Date(iso));
  const now = new Date('2026-12-10T22:00:00-03:00');

  it('counts days in a row ending today', () => {
    const days = new Set([day('2026-12-10T12:00:00-03:00'), day('2026-12-09T12:00:00-03:00'), day('2026-12-08T12:00:00-03:00'), day('2026-12-06T12:00:00-03:00')]);
    expect(streak(days, now)).toEqual({ length: 3, start: '2026-12-08' });
  });

  it('keeps yesterday\'s run alive while today is still open', () => {
    const days = new Set([day('2026-12-09T12:00:00-03:00'), day('2026-12-08T12:00:00-03:00')]);
    expect(streak(days, now).length).toBe(2);
  });

  it('uses the owner\'s day, not UTC', () => {
    // 23:30 in São Paulo is already the next day in UTC.
    expect(localDay(new Date('2026-12-10T23:30:00-03:00'))).toBe('2026-12-10');
  });
});
