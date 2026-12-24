/**
 * Which sidebar item lights up.
 *
 * Exactly one, always: two highlighted items read as a broken app, and the
 * nested routes here (/projects, /projects/new, /projects/:id) are the shape
 * that produces them.
 */
import { describe, expect, it } from 'vitest';
import { NAV_ITEMS, activeHref } from '@/components/layout/navigation';

describe('sidebar active route', () => {
  const cases: Array<[string, string | null]> = [
    ['/dashboard', '/dashboard'],
    ['/projects', '/projects'],
    ['/projects/new', '/projects'],
    ['/projects/cm123abc', '/projects'],
    ['/projects/cm123abc/clips/xyz', '/projects'],
    ['/templates', '/templates'],
    ['/settings', '/settings'],
    ['/somewhere-else', null],
  ];

  it.each(cases)('%s highlights %s', (pathname, expected) => {
    expect(activeHref(pathname)).toBe(expected);
  });

  it('gives every place its own address, so one item at most is lit', () => {
    const hrefs = NAV_ITEMS.map((i) => i.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it('prefers the more specific item when two could match', () => {
    const items = [...NAV_ITEMS, { ...NAV_ITEMS[0]!, href: '/projects/new' }];
    expect(activeHref('/projects/new', items)).toBe('/projects/new');
  });

  it('keeps the dock to the five places of the phone (Lumi has its pill at the top)', () => {
    expect(NAV_ITEMS.filter((i) => i.dock).map((i) => i.label)).toEqual(['Início', 'Revisão', 'Métricas', 'Agenda', 'Viewx']);
  });
});
