/** The Portuguese names of what a design is made of, for the site's editor and the phone's. */
import type { SfxSound } from '@/lib/sfx';
import type { AnimationName, EFFECTS } from './schema';

export const LOOK_WORDS: Record<string, string> = { vivo: 'Vivo', cinema: 'Cinema', frio: 'Frio', quente: 'Quente', pb: 'Preto e branco', claro: 'Claro' };
export const EFFECT_WORDS: Record<(typeof EFFECTS)[number], string> = { flash: 'Clarão', shake: 'Tremida', blur: 'Desfoque', bw: 'Preto e branco', darken: 'Escurecer' };
export const SHAPE_WORDS: Record<string, string> = { rect: 'Retângulo', ellipse: 'Círculo', ring: 'Anel', arrow: 'Seta', line: 'Linha' };
export const MOTION_WORDS: Record<AnimationName, string> = {
  none: 'Nenhuma', fade: 'Suave', pop: 'Salto', zoom: 'Zoom', 'slide-up': 'Para cima', 'slide-down': 'Para baixo', 'slide-left': 'Para a esquerda', 'slide-right': 'Para a direita',
};
export const SOUND_WORDS: Record<SfxSound, string> = {
  whoosh: 'Vento', pop: 'Estalo', boom: 'Impacto', riser: 'Subida', click: 'Clique', ding: 'Sino', camera: 'Câmera', glitch: 'Falha', suspense: 'Suspense', beep: 'Bipe', wrong: 'Errado', crowd: 'Torcida',
};
export const FOLLOW_WORDS: Record<string, string> = {
  'face-tracking': 'Seguindo a pessoa', 'speaker-tracking': 'Seguindo quem fala', motion: 'Seguindo o movimento', center: 'Parado no centro', manual: 'Posição sua',
};
