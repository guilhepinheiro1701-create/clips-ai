/** The clip's title on screen: the layer the pipeline adds, and the one place its default look is decided. */
import type { AspectRatio, TextOverlay } from '@/types';
import type { EditorState } from '@/lib/editor-state';
import { EMPTY_DESIGN, resolveDesign, textLayerSchema, type Design, type TextLayer } from './schema';

/** The title keeps one id, so "change the title" always finds it. */
export const TITLE_ID = 'headline';
export const DEFAULT_TITLE_PRESET = 'placa';

/** Height of the title on a full frame: under the platforms' own buttons, above most faces. */
const TITLE_Y: Record<string, number> = { '9:16': 0.17, '1:1': 0.13, '16:9': 0.13 };

/**
 * A title that stays for the whole clip: whoever scrolls in halfway still
 * reads what it is about. It sits on the seam of a stacked layout.
 */
export function titleLayer(text: string, aspect: AspectRatio, patch: Partial<TextLayer> = {}): TextLayer | null {
  const clean = text.replace(/[ \t]+/g, ' ').trim().slice(0, 500);
  if (!clean) return null;
  return textLayerSchema.parse({
    id: TITLE_ID,
    kind: 'text',
    name: 'Title',
    text: clean,
    preset: DEFAULT_TITLE_PRESET,
    x: 0.5,
    y: TITLE_Y[aspect] ?? 0.17,
    anchor: 'seam',
    maxLines: 3,
    ...patch,
  });
}

/** The yellow bar clips were given before, as the pipeline wrote it. Restyled by hand, it is the author's. */
function isOldHeadline(o: TextOverlay): boolean {
  return o.id === TITLE_ID && o.backgroundColor === '#FFD400' && o.color === '#0A0A0A' && o.fontWeight === 900;
}

/**
 * What a clip draws: its design, with an old yellow headline turned into
 * today's title. Every reader goes through here, so the preview and the export
 * agree without rewriting stored clips.
 */
export function clipDesign(state: Pick<EditorState, 'design' | 'overlays'>, aspect: AspectRatio): { design: Design; overlays: TextOverlay[] } {
  const design = state.design ? resolveDesign(state.design) : EMPTY_DESIGN;
  const overlays = state.overlays ?? [];
  const old = overlays.find(isOldHeadline);
  if (!old) return { design, overlays };
  const rest = overlays.filter((o) => o !== old);
  if (design.layers.some((l) => l.id === TITLE_ID)) return { design, overlays: rest };
  const title = titleLayer(old.text.replace(/\s*\n\s*/g, ' '), aspect);
  return { design: title ? { ...design, layers: [...design.layers, title] } : design, overlays: rest };
}
