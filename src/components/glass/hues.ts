/** The colour of every place and project. No client code, so server components can use it too. */
export const HUE = {
  home: 285,
  review: 345,
  metrics: 190,
  calendar: 252,
  viewx: 85,
  rivals: 48,
  projects: 165,
  library: 130,
  clips: 78,
  alerts: 28,
  tools: 210,
  lumi: 72,
} as const;

const ROUTES: Array<[prefix: string, hue: number]> = [
  ['/lumi', HUE.lumi],
  ['/review', HUE.review],
  ['/analytics', HUE.metrics],
  ['/plano', HUE.calendar],
  ['/post', HUE.calendar],
  ['/viewx', HUE.viewx],
  ['/rivals', HUE.rivals],
  ['/projects', HUE.projects],
  ['/clips', HUE.projects],
  ['/library', HUE.library],
  ['/favorites', HUE.clips],
  ['/templates', HUE.tools],
  ['/thumbnails', HUE.tools],
  ['/brand-kit', HUE.tools],
  ['/learning', HUE.tools],
  ['/settings', HUE.tools],
];

export function routeHue(pathname: string): number {
  return ROUTES.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`))?.[1] ?? HUE.home;
}

const WHEEL = [278, 252, 225, 195, 158, 130, 78, 52, 28, 8, 345, 308];

/** A project keeps its colour wherever it or its clips appear. The hash is Java's, as on the phone. */
export function projectHue(projectId: string): number {
  let hash = 0;
  for (let i = 0; i < projectId.length; i++) hash = (Math.imul(31, hash) + projectId.charCodeAt(i)) | 0;
  return WHEEL[((hash % WHEEL.length) + WHEEL.length) % WHEEL.length]!;
}

/** Inline style that puts one element, and all inside it, in another light. */
export const lit = (hue: number) => ({ '--hue': hue }) as React.CSSProperties;
