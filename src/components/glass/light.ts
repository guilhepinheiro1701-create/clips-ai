'use client';

/**
 * Whose light the room is in.
 *
 * One hue colours the wallpaper, the solid buttons and every selection. The
 * shell sets the hue of the route; a page about one project puts the project's
 * own colour over it while it is open. The numbers are the phone app's, so a
 * place and a project have the same colour on both.
 */
import { useEffect } from 'react';
import { HUE, lit, projectHue, routeHue } from './hues';

export { HUE, lit, projectHue, routeHue };

let route: number = HUE.home;
const over: Array<{ hue: number }> = [];
const apply = () => document.documentElement.style.setProperty('--hue', String(over.at(-1)?.hue ?? route));

/** For the shell alone. */
export function useRouteLight(pathname: string) {
  useEffect(() => {
    route = routeHue(pathname);
    apply();
  }, [pathname]);
}

/** Light the whole room in this hue while the page is open. */
export function useLight(hue: number | null | undefined) {
  useEffect(() => {
    if (hue == null) return;
    const mine = { hue };
    over.push(mine);
    apply();
    return () => {
      over.splice(over.indexOf(mine), 1);
      apply();
    };
  }, [hue]);
}
