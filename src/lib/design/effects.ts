/** The numbers behind the timed effects, shared by the preview and the export. */

/** A shaken picture is enlarged this much, so its edges never show. */
export const SHAKE_ZOOM = 1.06;
/** Canvas pixels; stays inside what SHAKE_ZOOM leaves over (1080 px wide). */
export const shakePixels = (strength: number) => 6 + strength * 24;
export const shakeOffset = (t: number, strength: number) => ({
  x: -shakePixels(strength) * Math.sin(t * 61),
  y: -shakePixels(strength) * Math.sin(t * 47 + 1),
});
export const blurSigma = (strength: number) => 2 + strength * 28;
