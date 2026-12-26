'use client';

/**
 * The clip preview.
 *
 * Plays the *source* video inside a crop window that matches the reframe plan,
 * with captions and overlays composited on top. That means the preview shows
 * the actual framing that will be rendered, not the uncropped source.
 *
 * The playhead is confined to the clip's trim range: playback starts at
 * `start`, and reaching `end` pauses and rewinds rather than running on into
 * the rest of the source.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Pause, Play, VideoOff, Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Slider } from '@/components/ui/slider';
import { ZOOM_ANCHOR_Y, zoomAt } from '@/lib/zoom-curve';
import { CaptionOverlay } from './caption-overlay';
import { musicGain, musicSpeechRanges, type MusicSettings } from '@/lib/music';
import { outputDuration, toOutputTime } from '@/lib/pauses';
import { OVERLAY_FONT_BOX, OVERLAY_LINE_PITCH, overlayFontSize, overlayLines, overlayPadding } from '@/lib/overlay-text';
import { wideAt, windowAt } from '@/video/reframe';
import { FULL_LAYOUT, gameCrop, reactPanels, splitPanels, type ClipLayout } from '@/lib/layout';
import { EMPTY_DESIGN, type Design } from '@/lib/design/schema';
import { buildScene, type MediaInfo } from '@/lib/design/scene';
import { BrollStage, effectsAt, LayerStage, lookCss, LookFilter, SoundStage, Vignette, type StageClock } from './design-stage';
import { ASPECT_DIMENSIONS, type AspectRatio, type CaptionCue, type CaptionStyleConfig, type ReframePlan, type TextOverlay } from '@/types';
import { cn, clamp, formatTimecode } from '@/lib/utils';

export interface PreviewMusic extends Pick<MusicSettings, 'volume' | 'duck' | 'duckLevel' | 'offsetSec'> {
  url: string;
  trackDurationSec: number;
  /** Where words are, clip seconds (before cuts). */
  speech: Array<{ start: number; end: number }>;
}

export interface ClipPreviewProps {
  src: string;
  poster?: string;
  start: number;
  end: number;
  aspectRatio: AspectRatio;
  reframe: ReframePlan | null;
  captions: CaptionCue[];
  captionStyle: CaptionStyleConfig;
  overlays: TextOverlay[];
  zoom: number;
  /** The clip's auto-zoom plan when it is on: drawn as the render draws it. */
  autoZoom?: { keyframes: Array<{ t: number; z: number }> } | null;
  sourceWidth: number;
  sourceHeight: number;
  /** Full frame, or the webcam and the game stacked — drawn the way the render stacks them. */
  layout?: ClipLayout;
  /** Clip-relative ranges the render cuts out; playback jumps over them. */
  skipRanges?: Array<{ start: number; end: number }>;
  /** Music under the clip, played with the same dips the render applies. */
  music?: PreviewMusic | null;
  /** Layers, footage, colour, effects, sounds and speed (src/lib/design). */
  design?: Design;
  /** What the library knows of the design's media, with where to load it. */
  media?: Record<string, MediaInfo & { url: string }>;
  /** Where words are, clip seconds: sounds that dip do it there. */
  speech?: Array<{ start: number; end: number }>;
  /** Clip-relative seconds, controlled by the timeline. */
  currentTime: number;
  onTimeChange: (time: number) => void;
  playing: boolean;
  onPlayingChange: (playing: boolean) => void;
  className?: string;
}

const NO_MEDIA: Record<string, MediaInfo & { url: string }> = {};
const NO_RANGES: Array<{ start: number; end: number }> = [];

/** Height budget for the preview box, set by the editor's layout. Width is derived from it. */
const PREVIEW_MAX_HEIGHT = 'var(--stage-height, 46vh)';

export function ClipPreview({
  src,
  poster,
  start,
  end,
  aspectRatio,
  reframe,
  captions,
  captionStyle,
  overlays,
  zoom,
  autoZoom,
  sourceWidth,
  sourceHeight,
  layout,
  skipRanges,
  music,
  design = EMPTY_DESIGN,
  media = NO_MEDIA,
  speech = NO_RANGES,
  currentTime,
  onTimeChange,
  playing,
  onPlayingChange,
  className,
}: ClipPreviewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const camRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number | null>(null);
  const seekingRef = useRef(false);
  // A ref, so a change to the cuts does not restart the playback loop.
  const skipRangesRef = useRef(skipRanges ?? []);
  skipRangesRef.current = skipRanges ?? [];

  const [ready, setReady] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0 });

  const duration = Math.max(0.01, end - start);
  const canvas = ASPECT_DIMENSIONS[aspectRatio] ?? ASPECT_DIMENSIONS['9:16'];

  // Measure the preview box so caption sizes can be scaled to it.
  useLayoutEffect(() => {
    const node = frameRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setFrameSize({ width, height });
    });
    observer.observe(node);
    setFrameSize({ width: node.clientWidth, height: node.clientHeight });
    return () => observer.disconnect();
  }, []);

  // Drive the clip-relative playhead from the video element.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const tick = () => {
      if (!video.paused && !video.ended && !seekingRef.current) {
        const relative = video.currentTime - start;
        // Play the clip as it will render: jump the pauses that are cut.
        const cut = skipRangesRef.current.find((r) => relative >= r.start && relative < r.end - 0.02);
        if (cut) {
          video.currentTime = start + cut.end;
          onTimeChange(cut.end);
        } else if (relative >= duration) {
          // Reaching the trim end stops playback rather than running on.
          video.pause();
          video.currentTime = start;
          onTimeChange(0);
          onPlayingChange(false);
        } else {
          onTimeChange(Math.max(0, relative));
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [start, duration, onTimeChange, onPlayingChange]);

  // Keep the element in sync with external seeks (timeline scrubbing).
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !ready) return;
    const target = start + clamp(currentTime, 0, duration);
    if (Math.abs(video.currentTime - target) > 0.12) {
      seekingRef.current = true;
      video.currentTime = target;
    }
  }, [currentTime, start, duration, ready]);

  // Play/pause is a controlled prop; `play()` can reject and must be handled.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !ready) return;

    if (playing && video.paused) {
      void video.play().catch(() => {
        // Autoplay policy, or the element was removed mid-promise.
        onPlayingChange(false);
      });
    } else if (!playing && !video.paused) {
      video.pause();
    }
  }, [playing, ready, onPlayingChange]);

  useEffect(() => {
    const video = videoRef.current;
    if (video) {
      const silenced = design.voice.mutes.some((m) => currentTime >= m.start && currentTime < m.end);
      video.volume = silenced ? 0 : clamp(volume * design.voice.volume, 0, 1);
      video.muted = muted;
      video.playbackRate = design.speed;
    }
  }, [volume, muted, design.voice, design.speed, currentTime, ready]);

  // --- The design, worked out by the function the export uses -------------
  const removed = skipRanges ?? NO_RANGES;
  const scene = useMemo(
    () => buildScene({ design, aspectRatio, layout: layout ?? FULL_LAYOUT, duration, removed, media }),
    [design, aspectRatio, layout, duration, removed, media],
  );
  const outSpeech = useMemo(() => musicSpeechRanges(speech, removed), [speech, removed]);
  const urls = useMemo(() => Object.fromEntries(Object.entries(media).map(([id, m]) => [id, m.url])), [media]);
  const outTime = toOutputTime(clamp(currentTime, 0, duration), removed);
  const clock: StageClock = { time: outTime, playing, speed: design.speed, volume: muted ? 0 : volume };
  const stageScale = frameSize.height / canvas.height;
  const effects = effectsAt(scene, outTime, stageScale);

  // --- Music: a second element, slaved to the video's clock ---------------
  // It follows the output timeline (pauses cut), loops over the track, and
  // its volume is the render's curve (src/lib/music.ts) times the player's.
  const musicRef = useRef<HTMLAudioElement>(null);
  const musicRanges = useMemo(
    () => (music ? musicSpeechRanges(music.speech, skipRanges ?? []) : []),
    [music, skipRanges],
  );
  const outDuration = useMemo(() => outputDuration(duration, skipRanges ?? []), [duration, skipRanges]);
  useEffect(() => {
    const el = musicRef.current;
    if (!el || !music) return;
    const tOut = toOutputTime(clamp(currentTime, 0, duration), skipRanges ?? []);
    const length = el.duration > 0 && Number.isFinite(el.duration) ? el.duration : music.trackDurationSec;
    // The music keeps its own pace when the clip is sped up.
    const played = music.offsetSec + tOut / design.speed;
    const want = length > 0 ? played % length : played;
    if (Math.abs(el.currentTime - want) > 0.25) el.currentTime = want;
    el.volume = clamp(musicGain(tOut, music, musicRanges, outDuration) * volume, 0, 1);
    el.muted = muted;
    if (playing && el.paused) void el.play().catch(() => {});
    if (!playing && !el.paused) el.pause();
  }, [music, currentTime, duration, skipRanges, musicRanges, outDuration, volume, muted, playing, design.speed]);

  const onLoadedMetadata = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    setReady(true);
    setError(null);
    video.currentTime = start + clamp(currentTime, 0, duration);
  }, [start, currentTime, duration]);

  // Split layout: the same panel sizes and game crop the renderer computes, so
  // the preview is the render rather than an approximation of it.
  const split = layout?.kind === 'split' && sourceWidth > 0 && sourceHeight > 0 ? layout : null;
  const react = layout?.kind === 'react' && sourceWidth > 0 && sourceHeight > 0 ? layout : null;
  const reactRects = react ? reactPanels(react, aspectRatio) : null;
  // In the react layout the talk is the panel that follows the crop, and the
  // footage has the one the webcam has in the split.
  const panels = split
    ? splitPanels(split, aspectRatio)
    : reactRects
      ? { width: canvas.width, camHeight: reactRects.broll.h, gameHeight: reactRects.speaker.h }
      : null;
  const camFraction = panels ? panels.camHeight / canvas.height : 0;
  const gameBox = { width: frameSize.width, height: frameSize.height * (1 - camFraction) };
  const camOnTop = react ? react.position === 'bottom' : split?.camPosition !== 'bottom';

  // Compute the crop transform: scale the source so the crop window fills the
  // preview, then translate so the window's top-left lands at the origin.
  // Stretches shown whole cover the canvas, except in the react layout (render.ts, step 3b).
  const wideShot = react ? null : wideAt(reframe, start + currentTime);
  const reframeWindow = reframe ? windowAt(reframe, start + currentTime) : null;
  const crop =
    panels
      ? gameCrop(
          sourceWidth,
          sourceHeight,
          panels,
          reframeWindow ? reframeWindow.x + reframeWindow.w / 2 : sourceWidth / 2,
          split?.cam,
        )
      : reframeWindow;
  const cropWidth = crop?.w ?? sourceWidth;
  const cropHeight = crop?.h ?? sourceHeight;
  const cropX = crop?.x ?? 0;
  const cropY = crop?.y ?? 0;

  const fitScale =
    cropWidth > 0 && cropHeight > 0 && gameBox.width > 0 && gameBox.height > 0
      ? Math.max(gameBox.width / cropWidth, gameBox.height / cropHeight)
      : 1;

  // The cam panel is drawn from the one <video> element onto a canvas every
  // frame. A second <video> would have to be kept in sync with the first
  // through every seek, stall and trim; a canvas copy cannot drift.
  useEffect(() => {
    if (!split && !react) return;
    let id = 0;
    const draw = () => {
      const video = videoRef.current;
      const target = camRef.current;
      if (video && target && video.readyState >= 2 && target.width > 0 && target.height > 0) {
        const ctx = target.getContext('2d');
        if (ctx) {
          // Cover-fit, centred: what ffmpeg's `increase` scale plus centre crop does.
          // Under the footage the talk is blurred and dark: what shows where no footage is laid.
          const cam = split?.cam ?? { x: 0, y: 0, w: sourceWidth, h: sourceHeight };
          const panelAspect = target.width / target.height;
          let sw = cam.w;
          let sh = cam.h;
          if (cam.w / cam.h > panelAspect) sw = cam.h * panelAspect;
          else sh = cam.w / panelAspect;
          const sx = cam.x + (cam.w - sw) / 2;
          const sy = cam.y + (cam.h - sh) / 2;
          // The cam region is in source pixels, but the element may be playing
          // the smaller browser proxy (854×480 for a 720p source): drawImage
          // reads the element's own pixels, so the rectangle is scaled to them.
          const kx = video.videoWidth / sourceWidth;
          const ky = video.videoHeight / sourceHeight;
          ctx.drawImage(video, sx * kx, sy * ky, sw * kx, sh * ky, 0, 0, target.width, target.height);
        }
      }
      id = requestAnimationFrame(draw);
    };
    id = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(id);
  }, [split, react, sourceWidth, sourceHeight]);
  // The zoom the render uses at this instant: an animated plan replaces the
  // fixed zoom (render.ts does the same), eased by the same curve (zoomAt).
  const animated =
    autoZoom && autoZoom.keyframes.length > 1 && autoZoom.keyframes.some((k) => Math.abs(k.z - autoZoom.keyframes[0].z) > 0.005);
  const zoomNow = animated ? zoomAt({ keyframes: autoZoom!.keyframes }, currentTime) : clamp(zoom, 1, 3);
  const effectiveScale = fitScale * zoomNow;
  // The render zooms in on a point ZOOM_ANCHOR_Y down the frame, not its
  // centre; this moves the picture by the same amount.
  const anchorShift = fitScale * (0.5 - ZOOM_ANCHOR_Y) * cropHeight * (zoomNow - 1);

  const videoStyle: React.CSSProperties = {
    position: 'absolute',
    width: sourceWidth,
    height: sourceHeight,
    maxWidth: 'none',
    left: '50%',
    top: '50%',
    transform: `translate(-50%, -50%) translate(0px, ${anchorShift}px) scale(${effectiveScale}) translate(${(sourceWidth / 2 - (cropX + cropWidth / 2))}px, ${(sourceHeight / 2 - (cropY + cropHeight / 2))}px)`,
    transformOrigin: 'center',
    // The crop follows keyframes at 60fps; a transition would lag behind it.
    transition: 'none',
  };

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      {/*
        Sizing the frame needs care: `width:100%` plus `max-height` would clamp
        the height while leaving the width alone, squashing the aspect ratio and
        showing the user a crop that is not the one being rendered. Driving the
        *width* from the height budget keeps the box exactly on ratio at every
        viewport size.
      */}
      <div
        ref={frameRef}
        className="stage-type relative mx-auto overflow-hidden rounded-2xl bg-black shadow-[0_24px_60px_-20px_rgb(0_0_0/0.8),0_0_0_1px_rgb(255_255_255/0.08)]"
        style={{
          aspectRatio: `${canvas.width} / ${canvas.height}`,
          width: `min(100%, calc(${PREVIEW_MAX_HEIGHT} * ${canvas.width / canvas.height}))`,
        }}
      >
        <LookFilter id="clip-look" look={design.look} />
        <div className="absolute inset-0" style={{ filter: effects.filter, transform: effects.transform }}>
        <div className="absolute inset-0" style={{ filter: lookCss('clip-look', design.look) }}>
        {panels && (
          <canvas
            ref={camRef}
            aria-label={split ? 'Painel da webcam' : 'Painel dos lances'}
            className="absolute inset-x-0 block w-full bg-black"
            width={Math.round(frameSize.width * (typeof window !== 'undefined' ? window.devicePixelRatio : 1))}
            height={Math.round(frameSize.height * camFraction * (typeof window !== 'undefined' ? window.devicePixelRatio : 1))}
            style={{
              height: frameSize.height * camFraction,
              top: camOnTop ? 0 : gameBox.height,
              filter: react ? `blur(${40 * stageScale}px) brightness(0.6)` : undefined,
            }}
          />
        )}
        <div
          className="absolute inset-x-0 overflow-hidden"
          style={panels ? { top: camOnTop ? frameSize.height * camFraction : 0, height: gameBox.height } : { top: 0, bottom: 0 }}
        >
        {music && <audio ref={musicRef} src={music.url} preload="auto" loop className="hidden" />}
        <video
          ref={videoRef}
          src={src}
          poster={poster}
          preload="metadata"
          playsInline
          style={videoStyle}
          onLoadedMetadata={onLoadedMetadata}
          onWaiting={() => setBuffering(true)}
          onPlaying={() => setBuffering(false)}
          onCanPlay={() => setBuffering(false)}
          onSeeked={() => {
            seekingRef.current = false;
            setBuffering(false);
          }}
          onPlay={() => onPlayingChange(true)}
          onPause={() => onPlayingChange(false)}
          onError={() =>
            setError('O vídeo não abriu. Ele pode ainda estar chegando, ou o arquivo sumiu.')
          }
        />
        </div>
        {wideShot && <WideShot shot={wideShot} videoRef={videoRef} width={frameSize.width} height={frameSize.height} scale={stageScale} />}
        </div>
        <Vignette look={design.look} width={canvas.width} height={canvas.height} />
        {frameSize.height > 0 && <BrollStage scene={scene} urls={urls} clock={clock} look={design.brollLook} scale={stageScale} />}
        {reactRects && (
          <div
            className="absolute inset-x-0 bg-black"
            style={{ top: (Math.min(reactRects.speaker.y + reactRects.speaker.h, reactRects.broll.y + reactRects.broll.h) - 3) * stageScale, height: 6 * stageScale }}
          />
        )}
        </div>
        {effects.sheets.map((s, i) => (
          <div key={i} aria-hidden className="pointer-events-none absolute inset-0" style={{ backgroundColor: s.color, opacity: s.opacity }} />
        ))}
        <SoundStage scene={scene} urls={urls} clock={clock} speech={outSpeech} />
        {frameSize.height > 0 && <LayerStage scene={scene} over={false} urls={urls} clock={clock} scale={stageScale} />}

        {frameSize.height > 0 && (
          <CaptionOverlay
            cues={captions}
            style={captionStyle}
            aspectRatio={aspectRatio}
            time={currentTime}
            previewHeight={frameSize.height}
          />
        )}

        {/* Text overlays, positioned in normalised canvas space by the export's
            rules (src/lib/overlay-text.ts): Inter at the overlay's weight, (x, y)
            the centre of the block, each line centred in its pitch with its own box. */}
        {overlays
          .filter((o) => currentTime >= o.start && currentTime <= o.end && o.text.trim())
          .map((overlay) => {
            const scale = frameSize.height / canvas.height;
            const fontSize = overlayFontSize(overlay, canvas.width);
            const size = fontSize * scale;
            const boxed = overlay.backgroundColor && overlay.backgroundColor !== 'transparent';
            const pad = overlayPadding(fontSize);
            return (
              <div
                key={overlay.id}
                className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center whitespace-pre text-center"
                style={{
                  left: `${overlay.x * 100}%`,
                  top: `${overlay.y * 100}%`,
                  fontFamily: 'Inter, sans-serif',
                  fontSize: size,
                  fontWeight: overlay.fontWeight,
                  color: overlay.color,
                  textShadow: '0 0 2px rgba(0,0,0,0.7), 0 0 2px rgba(0,0,0,0.7)',
                }}
                aria-hidden
              >
                {overlayLines(overlay).map((line, i) => (
                  <div key={i} className="flex items-center" style={{ height: size * OVERLAY_LINE_PITCH }}>
                    <span
                      style={{
                        lineHeight: OVERLAY_FONT_BOX,
                        ...(boxed
                          ? {
                              backgroundColor: hexWithAlpha(overlay.backgroundColor, 0.75),
                              padding: `${pad.v * scale}px ${pad.h * scale}px`,
                            }
                          : {}),
                      }}
                    >
                      {line}
                    </span>
                  </div>
                ))}
              </div>
            );
          })}

        {frameSize.height > 0 && <LayerStage scene={scene} over urls={urls} clock={clock} scale={stageScale} />}
        {design.progress && (
          <div
            aria-hidden
            className="pointer-events-none absolute left-0"
            style={{
              backgroundColor: design.progress.color,
              height: design.progress.height * stageScale,
              width: `${(100 * outTime) / Math.max(0.1, scene.duration)}%`,
              ...(design.progress.position === 'top' ? { top: 0 } : { bottom: 0 }),
            }}
          />
        )}

        {(buffering || !ready) && !error && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center bg-black/30">
            <Spinner className="size-8" />
          </div>
        )}

        {error && (
          <div className="absolute inset-0 grid place-items-center bg-black/85 p-6 text-center">
            <div className="flex max-w-xs flex-col items-center gap-2">
              <span className="grid size-10 place-items-center rounded-full bg-white/10">
                <VideoOff className="size-5 text-white/70" />
              </span>
              <p className="text-[15px] leading-[21px] text-white/90">{error}</p>
            </div>
          </div>
        )}

        {/* Click-to-toggle play, with a visible affordance while paused. */}
        <button
          type="button"
          onClick={() => onPlayingChange(!playing)}
          disabled={!ready || Boolean(error)}
          className="absolute inset-0 grid place-items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          aria-label={playing ? 'Pausar' : 'Tocar'}
        >
          {!playing && ready && !error && (
            <span className="grid size-16 place-items-center rounded-full bg-black/45 backdrop-blur-md transition-transform hover:scale-105">
              <Play className="size-6 translate-x-0.5 fill-white text-white" />
            </span>
          )}
        </button>
      </div>

      {/* Transport */}
      <div className="mx-auto flex w-full max-w-xl items-center gap-2">
        <Button size="icon" onClick={() => onPlayingChange(!playing)} disabled={!ready || Boolean(error)} aria-label={playing ? 'Pausar' : 'Tocar'}>
          {playing ? <Pause className="fill-current" /> : <Play className="translate-x-px fill-current" />}
        </Button>
        <span className="w-[86px] shrink-0 whitespace-nowrap text-center text-[13px] tabular-nums text-muted-foreground"><span className="text-foreground">{formatTimecode(currentTime, 0)}</span> / {formatTimecode(duration, 0)}</span>
        <Slider value={[clamp(currentTime, 0, duration)]} min={0} max={duration} step={0.02} onValueChange={([next]) => onTimeChange(next!)} className="flex-1" aria-label="Posição" />
        <Button variant="ghost" size="icon" onClick={() => setMuted((m) => !m)} aria-label={muted ? 'Ligar o som' : 'Tirar o som'}>{muted || volume === 0 ? <VolumeX /> : <Volume2 />}</Button>
        <Slider
          value={[muted ? 0 : volume]} min={0} max={1} step={0.05} className="hidden w-20 sm:flex" aria-label="Volume"
          onValueChange={([next]) => { setVolume(next!); if (next! > 0) setMuted(false); }}
        />
        <Button variant="ghost" size="icon" className="hidden sm:inline-flex" onClick={() => frameRef.current?.requestFullscreen?.().catch(() => {})} aria-label="Tela cheia"><Maximize2 /></Button>
      </div>
    </div>
  );
}

/** #rrggbb at an opacity, as the export's boxcolor=…@0.75 draws it. */
function hexWithAlpha(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** A stretch shown whole, drawn from the playing video as render.ts lays it (step 3b). */
function WideShot({
  shot,
  videoRef,
  width,
  height,
  scale,
}: {
  shot: NonNullable<ReframePlan['wide']>[number];
  videoRef: React.RefObject<HTMLVideoElement | null>;
  width: number;
  height: number;
  scale: number;
}) {
  const backRef = useRef<HTMLCanvasElement>(null);
  const frontRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let id = 0;
    const draw = () => {
      const video = videoRef.current;
      const back = backRef.current;
      const front = frontRef.current;
      if (video && back && front && video.readyState >= 2 && back.width > 0) {
        const box = shot.box ?? { x: 0, y: 0, w: 1, h: 1 };
        const bx = box.x * video.videoWidth;
        const by = box.y * video.videoHeight;
        const bw = box.w * video.videoWidth;
        const bh = box.h * video.videoHeight;
        const aspect = back.width / back.height;
        const sw = Math.min(bw, bh * aspect);
        const sh = Math.min(bh, bw / aspect);
        const centre = shot.fill ? (shot.centerX ?? 0.5) : 0.5;
        back.getContext('2d')?.drawImage(video, bx + (bw - sw) * centre, by + (shot.fill ? 0 : (bh - sh) / 2), sw, sh, 0, 0, back.width, back.height);
        const ctx = front.getContext('2d');
        ctx?.clearRect(0, 0, front.width, front.height);
        if (!shot.fill) {
          const h = (front.width * bh) / bw;
          ctx?.drawImage(video, bx, by, bw, bh, 0, (front.height - h) / 2, front.width, h);
        }
      }
      id = requestAnimationFrame(draw);
    };
    id = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(id);
  }, [shot, videoRef]);
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
  const size = { width: Math.round(width * dpr), height: Math.round(height * dpr) };
  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden bg-black">
      {/* Slightly larger, so the blur's soft edge stays outside the frame. */}
      <canvas ref={backRef} {...size} className="absolute inset-0 h-full w-full" style={shot.fill ? undefined : { filter: `blur(${20 * scale}px)`, transform: 'scale(1.06)' }} />
      <canvas ref={frontRef} {...size} className="absolute inset-0 h-full w-full" />
    </div>
  );
}
