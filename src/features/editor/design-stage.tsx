'use client';

/**
 * Draws a clip's design over the editor's preview: footage, layers, effects
 * and sounds. Where everything is comes from buildScene and poseAt, the same
 * functions the export compiles into ffmpeg (src/video/compose.ts), and the
 * text and shapes are the same SVG, so what is seen here is what is rendered.
 *
 * Not drawn here: sharpening and the green-screen key, which only the export does.
 */
import { memo, useEffect, useMemo, useRef } from 'react';
import { layerArt, vignetteArt } from '@/lib/design/art';
import { blurSigma, SHAKE_ZOOM, shakeOffset } from '@/lib/design/effects';
import { lookColorMatrix, resolveLook } from '@/lib/design/look';
import { poseAt } from '@/lib/design/motion';
import type { Scene, SceneBroll, SceneLayer } from '@/lib/design/scene';
import type { Look } from '@/lib/design/schema';
import { duckAmount, type TimeRange } from '@/lib/music';
import { SFX_FILES } from '@/lib/sfx';
import { clamp } from '@/lib/utils';

export interface StageClock {
  /** Output seconds before the speed change: the scene's own time. */
  time: number;
  playing: boolean;
  speed: number;
  /** The player's own volume, 0-1; 0 when muted. */
  volume: number;
}

/** Colour as an SVG filter, referred to by `filter: url(#id)`. */
export function LookFilter({ id, look: raw }: { id: string; look: Partial<Look> | null }) {
  const look = resolveLook(raw);
  if (!look) return null;
  return (
    <svg aria-hidden className="absolute size-0">
      <filter id={id} colorInterpolationFilters="sRGB">
        <feColorMatrix type="matrix" values={lookColorMatrix(look)} />
      </filter>
    </svg>
  );
}
export const lookCss = (id: string, raw: Partial<Look> | null) => (resolveLook(raw) ? `url(#${id})` : undefined);

export function Vignette({ look: raw, width, height }: { look: Partial<Look> | null; width: number; height: number }) {
  const strength = resolveLook(raw)?.vignette ?? 0;
  if (strength <= 0.01) return null;
  return <Svg svg={vignetteArt(strength, { width, height }).svg} className="absolute inset-0 [&>svg]:size-full" />;
}

const Svg = memo(function Svg({ svg, className }: { svg: string; className?: string }) {
  return <div className={className} dangerouslySetInnerHTML={{ __html: svg }} />;
});

/** A media element kept on the clip's clock rather than its own. */
function useSlaved(at: number, clock: StageClock, rate: number, volume: number, active: boolean) {
  const ref = useRef<HTMLMediaElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.volume = clamp(volume * clock.volume, 0, 1);
    el.playbackRate = clamp(rate * clock.speed, 0.1, 8);
    const run = active && clock.playing;
    if (!run && !el.paused) el.pause();
    if (Math.abs(el.currentTime - at) > (run ? 0.2 : 0.02)) el.currentTime = Math.max(0, at);
    if (run && el.paused && !el.ended) void el.play().catch(() => {});
  });
  return ref;
}

interface FootageProps {
  url: string;
  still: boolean;
  /** Second of the media to show. */
  at: number;
  clock: StageClock;
  rate: number;
  volume: number;
  active: boolean;
  zoom: number;
  focusX: number;
  focusY: number;
}

function Footage({ url, still, at, clock, rate, volume, active, zoom, focusX, focusY }: FootageProps) {
  const ref = useSlaved(at, clock, rate, volume, active);
  const position = `${focusX * 100}% ${focusY * 100}%`;
  const style: React.CSSProperties = {
    objectFit: 'cover',
    objectPosition: position,
    transform: zoom > 1.0005 ? `scale(${zoom})` : undefined,
    transformOrigin: position,
  };
  return still ? (
    // eslint-disable-next-line @next/next/no-img-element -- a signed storage URL, not an optimisable asset
    <img src={url} alt="" className="block size-full max-w-none" style={style} />
  ) : (
    <video ref={ref as React.RefObject<HTMLVideoElement>} src={url} playsInline preload="auto" className="block size-full max-w-none" style={style} />
  );
}

const shown = (s: { a: number; b: number }, t: number) => t >= s.a - 0.0005 && t < s.b - 0.0005;
/** Loaded a little before its turn, so a cut does not open on black. */
const near = (s: { a: number; b: number }, t: number) => t >= s.a - 2 && t < s.b;
const zoomOf = (o: { zoom: number; zoomTo: number | null }, s: { a: number; b: number }, t: number) =>
  o.zoomTo === null ? o.zoom : o.zoom + (o.zoomTo - o.zoom) * clamp((t - s.a) / Math.max(0.05, s.b - s.a), 0, 1);

export function BrollStage({ scene, urls, clock, look, scale }: { scene: Scene; urls: Record<string, string>; clock: StageClock; look: Partial<Look> | null; scale: number }) {
  return (
    <>
      <LookFilter id="broll-look" look={look} />
      {scene.broll.filter((p) => near(p, clock.time) && urls[p.item.mediaId]).map((p) => (
        <BrollPiece key={p.item.id} piece={p} url={urls[p.item.mediaId]!} clock={clock} look={look} scale={scale} />
      ))}
    </>
  );
}

function BrollPiece({ piece, url, clock, look, scale }: { piece: SceneBroll; url: string; clock: StageClock; look: Partial<Look> | null; scale: number }) {
  const { item, rect, media } = piece;
  const t = clock.time;
  const active = shown(piece, t);
  const fade = Math.min(item.fade, (piece.b - piece.a) / 2);
  const opacity = fade > 0.03 ? clamp(Math.min((t - piece.a) / fade, (piece.b - t) / fade), 0, 1) : 1;
  return (
    <div
      className="absolute overflow-hidden"
      style={{
        left: rect.x * scale, top: rect.y * scale, width: rect.w * scale, height: rect.h * scale,
        opacity, visibility: active ? 'visible' : 'hidden', filter: lookCss('broll-look', look),
      }}
    >
      <Footage
        url={url} still={media.kind === 'image'} at={item.from + Math.max(0, t - piece.a) * item.speed} clock={clock} rate={item.speed}
        volume={item.volume} active={active} zoom={zoomOf(item, piece, t)} focusX={item.focusX} focusY={item.focusY}
      />
      <Vignette look={look} width={rect.w} height={rect.h} />
    </div>
  );
}

export function LayerStage({ scene, over, urls, clock, scale }: { scene: Scene; over: boolean; urls: Record<string, string>; clock: StageClock; scale: number }) {
  return (
    <>
      {scene.layers.filter((l) => l.over === over && near(l, clock.time)).map((l) => (
        <LayerView key={l.layer.id} item={l} scene={scene} url={'mediaId' in l.layer ? urls[l.layer.mediaId] : undefined} clock={clock} scale={scale} />
      ))}
    </>
  );
}

function LayerView({ item, scene, url, clock, scale }: { item: SceneLayer; scene: Scene; url?: string; clock: StageClock; scale: number }) {
  const { layer, motion, size, media } = item;
  const { canvas } = scene;
  const film = layer.kind === 'image' || layer.kind === 'video';
  // Drawn once, not at every frame: only its pose moves.
  const art = useMemo(() => (film ? null : layerArt(layer, canvas)), [film, layer, canvas.width, canvas.height]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = clock.time;
  const active = shown(item, t);
  const pose = poseAt(motion, clamp(t - item.a, 0, item.b - item.a), item.b - item.a);
  const box = film ? size && { width: size.w, height: size.h } : art;
  if (!box || (film && !url)) return null;
  const filterId = `look-${layer.id.replace(/[^\w-]/g, '')}`;
  const look = film ? layer.look : null;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute"
      style={{
        left: pose.x * canvas.width * scale,
        top: pose.y * canvas.height * scale,
        width: box.width * scale,
        height: box.height * scale,
        // Drawn art is already turned (layerArt); media is turned here.
        transform: `translate(-50%, -50%) ${film && layer.rotate ? `rotate(${layer.rotate}deg)` : ''} scale(${pose.scale})`,
        opacity: pose.opacity * layer.opacity,
        visibility: active ? 'visible' : 'hidden',
      }}
    >
      {film ? (
        <div className="relative size-full overflow-hidden" style={{ borderRadius: layer.radius * scale }}>
          <LookFilter id={filterId} look={look} />
          <div className="size-full" style={{ filter: lookCss(filterId, look) }}>
            <Footage
              url={url!} still={media?.kind !== 'video'} at={layer.kind === 'video' ? layer.from + Math.max(0, t - item.a) * layer.speed : 0} clock={clock}
              rate={layer.kind === 'video' ? layer.speed : 1} volume={layer.kind === 'video' ? layer.volume : 0} active={active}
              zoom={zoomOf(layer, item, t)} focusX={layer.focusX} focusY={layer.focusY}
            />
          </div>
          {layer.borderColor && layer.borderWidth > 0 && (
            <div className="absolute inset-0" style={{ border: `${layer.borderWidth * scale}px solid ${layer.borderColor}`, borderRadius: layer.radius * scale }} />
          )}
        </div>
      ) : layer.kind === 'svg' ? (
        // As an image, where nothing in it can run or load anything.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" className="size-full max-w-none" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(art!.svg)}`} />
      ) : (
        <Svg svg={fit(art!.svg)} className="size-full [&>svg]:size-full" />
      )}
    </div>
  );
}

/** Art sized by its box here, by its own pixels in the export. */
const fit = (svg: string) => (/^<svg[^>]*viewBox/.test(svg) ? svg : svg.replace(/^<svg([^>]*?)width="([\d.]+)" height="([\d.]+)"/, '<svg$1width="$2" height="$3" viewBox="0 0 $2 $3"'));

/** The timed effects on the picture at `t`: a CSS filter and transform for it, and the sheets over it. */
export function effectsAt(scene: Scene, t: number, scale: number) {
  const filters: string[] = [];
  let transform: string | undefined;
  const sheets: Array<{ color: string; opacity: number }> = [];
  for (const e of scene.effects) {
    if (!shown(e, t)) continue;
    const { type, strength, color } = e.effect;
    if (type === 'blur') filters.push(`blur(${blurSigma(strength) * scale}px)`);
    else if (type === 'bw') filters.push(`saturate(${1 - strength})`);
    else if (type === 'shake') {
      const o = shakeOffset(t, strength);
      transform = `translate(${o.x * scale}px, ${o.y * scale}px) scale(${SHAKE_ZOOM})`;
    } else if (type === 'darken') sheets.push({ color: '#000000', opacity: strength });
    else sheets.push({ color, opacity: strength * clamp((e.b - t) / (e.b - e.a), 0, 1) });
  }
  return { filter: filters.join(' ') || undefined, transform, sheets };
}

/** The design's sounds, each on its own element. */
export function SoundStage({ scene, urls, clock, speech }: { scene: Scene; urls: Record<string, string>; clock: StageClock; speech: TimeRange[] }) {
  return (
    <>
      {scene.sounds.filter((s) => near(s, clock.time)).map((s) => {
        const url = s.sound.sfx ? SFX_FILES[s.sound.sfx] : urls[s.sound.mediaId!];
        return url ? <SoundView key={s.sound.id} item={s} url={url} clock={clock} speech={speech} /> : null;
      })}
    </>
  );
}

function SoundView({ item, url, clock, speech }: { item: Scene['sounds'][number]; url: string; clock: StageClock; speech: TimeRange[] }) {
  const { sound } = item;
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const active = shown(item, clock.time);
    // A sound keeps its own pace: the clip's speed moves when it starts, not how it plays.
    const into = Math.max(0, clock.time - item.a) / clock.speed;
    const left = (item.b - clock.time) / clock.speed;
    let gain = sound.volume;
    if (sound.fadeIn) gain *= clamp(into / sound.fadeIn, 0, 1);
    if (sound.fadeOut) gain *= clamp(left / sound.fadeOut, 0, 1);
    if (sound.duck) gain *= 1 - 0.65 * duckAmount(clock.time, speech);
    el.volume = clamp(gain * clock.volume, 0, 1);
    const length = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : Infinity;
    let at = sound.from + into;
    const over = at >= length && !sound.loop;
    if (sound.loop && Number.isFinite(length)) at %= length;
    if (!active || !clock.playing || over) {
      if (!el.paused) el.pause();
      return;
    }
    if (Math.abs(el.currentTime - at) > 0.25) el.currentTime = at;
    if (el.paused) void el.play().catch(() => {});
  });
  return <audio ref={ref} src={url} loop={sound.loop} preload="auto" className="hidden" />;
}
