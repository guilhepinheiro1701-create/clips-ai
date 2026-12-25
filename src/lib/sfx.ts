/**
 * The bundled sound effects, laid by hand in the editor or by an AI
 * (add_sound). ClipForge never adds one by itself: the owner dislikes them.
 * The files are public/sfx/*.wav, made by scripts/make-sfx.mjs.
 */
/** Every bundled sound. */
export const SFX_NAMES = ['whoosh', 'pop', 'boom', 'riser', 'click', 'ding', 'camera', 'glitch', 'suspense', 'beep', 'wrong', 'crowd'] as const;
export type SfxSound = (typeof SFX_NAMES)[number];

/** Where each sound lives: a URL path for the editor, and under public/ for the renderer. */
export const SFX_FILES: Record<SfxSound, string> = {
  whoosh: '/sfx/whoosh.wav',
  pop: '/sfx/pop.wav',
  boom: '/sfx/boom.wav',
  riser: '/sfx/riser.wav',
  click: '/sfx/click.wav',
  ding: '/sfx/ding.wav',
  camera: '/sfx/camera.wav',
  glitch: '/sfx/glitch.wav',
  suspense: '/sfx/suspense.wav',
  beep: '/sfx/beep.wav',
  wrong: '/sfx/wrong.wav',
  crowd: '/sfx/crowd.wav',
};

/** What each one is for, told to the AI and shown in the editor. */
export const SFX_ABOUT: Record<SfxSound, string> = {
  whoosh: 'air swoosh, 0.7 s: a transition, a zoom, something sliding in',
  pop: 'soft blip, 0.16 s: a word or an image appearing',
  boom: 'deep cinematic hit, 1.6 s: a reveal, a punchline',
  riser: 'tension building up, 2 s: end it on the reveal',
  click: 'mouse click, 0.05 s',
  ding: 'bright bell, 1.2 s: a right answer, an idea',
  camera: 'camera shutter, 0.25 s: a freeze or a photo appearing',
  glitch: 'digital stutter, 0.4 s: an abrupt cut',
  suspense: 'low drone, 4 s: tension under a sentence',
  beep: 'censor beep, 1 s (loops): over a swear word',
  wrong: 'buzzer, 0.7 s: a mistake, a fail',
  crowd: 'stadium murmur, 8 s (loops): ambience under football footage',
};
