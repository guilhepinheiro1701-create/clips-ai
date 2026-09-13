/**
 * Which sidebar item lights up.
 *
 * Exactly one, always — two highlighted items read as a broken app, and the
 * nested routes here (/projects, /projects/new, /projects/:id) are the shape
 * that produces them.
 */
import { describe, expect, it } from 'vitest';
import { NAV_ITEMS, activeHref, isActive } from '@/components/layout/sidebar-nav';

describe('sidebar active route', () => {
  const cases: Array<[string, string | null]> = [
    ['/dashboard', '/dashboard'],
    ['/projects', '/projects'],
    // The one that was lighting up twice.
    ['/projects/new', '/projects/new'],
    ['/projects/cm123abc', '/projects'],
    ['/projects/cm123abc/clips/xyz', '/projects'],
    ['/templates', '/templates'],
    ['/settings', '/settings'],
    ['/somewhere-else', null],
  ];

  it.each(cases)('%s highlights %s', (pathname, expected) => {
    expect(activeHref(pathname)).toBe(expected);
  });

  it('never highlights two items at once', () => {
    for (const [pathname] of cases) {
      const lit = NAV_ITEMS.filter((item) => isActive(pathname, item));
      expect(lit.length, `${pathname} lit ${lit.map((i) => i.label).join(' + ')}`).toBeLessThanOrEqual(1);
    }
  });

  it('prefers the more specific item when two could match', () => {
    // /projects matches by prefix and /projects/new matches exactly.
    expect(activeHref('/projects/new')).toBe('/projects/new');
  });
});
