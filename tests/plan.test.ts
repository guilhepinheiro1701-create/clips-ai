import { describe, expect, it } from 'vitest';
import { CAMPAIGNS, daysLeft, projectViews } from '@/features/plan/plan-data';

describe('plan projection', () => {
  const from = new Date('2026-12-09T00:00:00-03:00');
  const to = new Date('2027-01-09T23:59:00-03:00');
  const points = projectViews(from, to);

  it('has one point per day and starts at zero', () => {
    expect(points.length).toBe(32);
    expect(points[0]).toMatchObject({ conservative: 0, base: 0, target: 0 });
  });

  it('keeps scenarios ordered and cumulative', () => {
    const last = points[points.length - 1];
    expect(last.target).toBeGreaterThan(last.base);
    expect(last.base).toBeGreaterThan(last.conservative);
    for (let i = 1; i < points.length; i++) expect(points[i].base).toBeGreaterThanOrEqual(points[i - 1].base);
  });

  it('holds the 5 clips per campaign per day rule', () => {
    for (const c of CAMPAIGNS) expect(c.perDay).toBeLessThanOrEqual(5);
  });

  it('counts days left to the end of the deadline day', () => {
    expect(daysLeft('2026-12-30', new Date('2026-12-09T12:00:00-03:00'))).toBe(22);
    expect(daysLeft('2026-12-01', new Date('2026-12-09T12:00:00-03:00'))).toBe(0);
  });
});
