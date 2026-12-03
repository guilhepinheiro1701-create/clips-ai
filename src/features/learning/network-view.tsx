'use client';

/**
 * The preset as a small neural network, in 3D: the score factors are the
 * input neurons, the examples sit in the middle wired to the factors they
 * rated high, and everything feeds one output, the clip's score. A factor
 * neuron's size and its link to the score show its multiplier; click one to
 * set it. Drawn on a canvas with a hand-rolled perspective: no 3D library.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { cn } from '@/lib/utils';

export interface NetFactor {
  key: string;
  label: string;
  value: number;
  learned: number;
  manual: boolean;
}

export interface NetExample {
  id: string;
  label: string;
  title: string | null;
  factors: unknown;
  status: string;
}

interface Node3 {
  id: string;
  kind: 'factor' | 'example' | 'output';
  x: number;
  y: number;
  z: number;
  r: number;
  label: string;
  tone: 'up' | 'down' | 'flat' | 'want' | 'avoid' | 'out';
}

function layout(factors: NetFactor[], examples: NetExample[]): { nodes: Node3[]; edges: Array<[string, string, number]> } {
  const nodes: Node3[] = [];
  const edges: Array<[string, string, number]> = [];
  // Input layer: the factors on a sphere-ish ring on the left.
  factors.forEach((f, i) => {
    const a = (i / factors.length) * Math.PI * 2;
    const ring = i % 2 === 0 ? 1 : 0.72;
    nodes.push({
      id: `f:${f.key}`,
      kind: 'factor',
      x: -1.2,
      y: Math.sin(a) * ring,
      z: Math.cos(a) * ring,
      r: 0.035 + 0.03 * f.value,
      label: f.label,
      tone: f.value > 1.05 ? 'up' : f.value < 0.95 ? 'down' : 'flat',
    });
    edges.push([`f:${f.key}`, 'out', f.value]);
  });
  // Hidden layer: the examples, wired to the factors they show most.
  const rated = examples.filter((e) => e.status === 'ready');
  rated.forEach((e, i) => {
    const a = (i / Math.max(1, rated.length)) * Math.PI * 2 + 0.3;
    nodes.push({
      id: `e:${e.id}`,
      kind: 'example',
      x: 0,
      y: Math.sin(a) * 0.55,
      z: Math.cos(a) * 0.55,
      r: 0.045,
      label: e.title ?? (e.label === 'avoid' ? 'Avoid' : 'Want'),
      tone: e.label === 'avoid' ? 'avoid' : 'want',
    });
    const ratings = (e.factors && typeof e.factors === 'object' ? e.factors : {}) as Record<string, number>;
    for (const f of factors) {
      const v = ratings[f.key];
      if (typeof v === 'number' && v >= 0.6) edges.push([`f:${f.key}`, `e:${e.id}`, v]);
    }
    edges.push([`e:${e.id}`, 'out', 1]);
  });
  nodes.push({ id: 'out', kind: 'output', x: 1.2, y: 0, z: 0, r: 0.09, label: 'Score', tone: 'out' });
  return { nodes, edges };
}

/** Colours from the theme, read off elements so canvas gets plain rgb strings. */
function themeColors(host: HTMLElement) {
  const probe = (cls: string) => {
    const el = document.createElement('span');
    el.className = cls;
    host.appendChild(el);
    const c = getComputedStyle(el).color;
    el.remove();
    return c;
  };
  return {
    fg: probe('text-foreground'),
    muted: probe('text-muted-foreground'),
    up: probe('text-emerald-500'),
    down: probe('text-rose-500'),
    want: probe('text-sky-500'),
    avoid: probe('text-amber-500'),
  };
}

export function NetworkView({
  factors,
  examples,
  onSetNeuron,
}: {
  factors: NetFactor[];
  examples: NetExample[];
  onSetNeuron: (factor: string, value: number | null) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef({ yaw: 0.6, pitch: 0.25, auto: true, drag: null as null | { x: number; y: number; yaw: number; pitch: number } });
  const projected = useRef<Array<{ node: Node3; sx: number; sy: number; sr: number }>>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const net = useRef(layout(factors, examples));
  net.current = layout(factors, examples);

  const draw = useCallback(() => {
    const c = canvas.current;
    const host = wrap.current;
    if (!c || !host) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (c.width !== w * dpr || c.height !== h * dpr) {
      c.width = w * dpr;
      c.height = h * dpr;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const colors = themeColors(host);
    const { yaw, pitch } = view.current;
    const scale = Math.min(w, h) * 0.38;
    const project = (n: { x: number; y: number; z: number }) => {
      const x1 = n.x * Math.cos(yaw) + n.z * Math.sin(yaw);
      const z1 = -n.x * Math.sin(yaw) + n.z * Math.cos(yaw);
      const y1 = n.y * Math.cos(pitch) - z1 * Math.sin(pitch);
      const z2 = n.y * Math.sin(pitch) + z1 * Math.cos(pitch);
      const p = 3.2 / (3.2 + z2);
      return { sx: w / 2 + x1 * scale * p, sy: h / 2 - y1 * scale * p, p, depth: z2 };
    };
    const byId = new Map(net.current.nodes.map((n) => [n.id, { node: n, ...project(n) }]));

    for (const [a, b, weight] of net.current.edges) {
      const pa = byId.get(a);
      const pb = byId.get(b);
      if (!pa || !pb) continue;
      const toOut = b === 'out' && pa.node.kind === 'factor';
      ctx.strokeStyle = toOut ? (weight > 1.05 ? colors.up : weight < 0.95 ? colors.down : colors.muted) : pb.node.tone === 'avoid' ? colors.avoid : colors.want;
      ctx.globalAlpha = toOut ? 0.25 + 0.3 * Math.min(1, Math.abs(weight - 1) * 2) : 0.18;
      ctx.lineWidth = toOut ? 0.6 + 2.2 * weight : 0.8;
      ctx.beginPath();
      ctx.moveTo(pa.sx, pa.sy);
      ctx.lineTo(pb.sx, pb.sy);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    const order = [...byId.values()].sort((a, b) => b.depth - a.depth);
    projected.current = [];
    for (const { node, sx, sy, p } of order) {
      const sr = node.r * scale * p;
      ctx.fillStyle =
        node.tone === 'up' ? colors.up : node.tone === 'down' ? colors.down : node.tone === 'want' ? colors.want : node.tone === 'avoid' ? colors.avoid : colors.fg;
      ctx.globalAlpha = node.tone === 'flat' ? 0.55 : 0.9;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
      if (selected === node.id) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = colors.fg;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = colors.muted;
      ctx.font = `${Math.round(10 + 2 * p)}px ui-sans-serif, system-ui`;
      ctx.fillText(node.label.slice(0, 26), sx + sr + 4, sy + 4);
      projected.current.push({ node, sx, sy, sr });
    }
    ctx.globalAlpha = 1;
  }, [selected]);

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      if (view.current.auto && !view.current.drag) view.current.yaw += 0.003;
      draw();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [draw]);

  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === wrap.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const pick = (e: React.PointerEvent) => {
    const rect = canvas.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const hit = [...projected.current].reverse().find((n) => Math.hypot(n.sx - x, n.sy - y) <= Math.max(8, n.sr + 3));
    setSelected(hit && hit.node.kind === 'factor' ? hit.node.id : null);
  };

  const factor = selected ? factors.find((f) => `f:${f.key}` === selected) : null;

  return (
    <div ref={wrap} className={cn('relative overflow-hidden rounded-lg border bg-background', full ? 'h-screen w-screen' : 'h-[420px]')}>
      <canvas
        ref={canvas}
        className="h-full w-full cursor-grab touch-none active:cursor-grabbing"
        onPointerDown={(e) => {
          view.current.drag = { x: e.clientX, y: e.clientY, yaw: view.current.yaw, pitch: view.current.pitch };
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = view.current.drag;
          if (!d) return;
          view.current.yaw = d.yaw + (e.clientX - d.x) * 0.008;
          view.current.pitch = Math.max(-1.3, Math.min(1.3, d.pitch + (e.clientY - d.y) * 0.008));
        }}
        onPointerUp={(e) => {
          const d = view.current.drag;
          view.current.drag = null;
          if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) pick(e);
          else view.current.auto = false;
        }}
      />
      <div className="absolute top-2 right-2 flex gap-1">
        <Button size="icon" variant="ghost" title="Spin" onClick={() => (view.current.auto = !view.current.auto)}>
          <RotateCcw className="size-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          title={full ? 'Exit full screen' : 'Full screen'}
          onClick={() => (full ? void document.exitFullscreen() : void wrap.current?.requestFullscreen())}
        >
          {full ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
        </Button>
      </div>
      <div className="pointer-events-none absolute bottom-2 left-3 text-xs text-muted-foreground">
        Left: factors (input neurons) · middle: your examples · right: the score. Green weighs more, red less. Drag to turn, click a
        factor to edit it.
      </div>
      {factor && (
        <div className="absolute top-2 left-2 w-72 space-y-3 rounded-md border bg-popover p-3 shadow-md">
          <div className="flex items-baseline justify-between">
            <span className="font-medium">{factor.label}</span>
            <span className="font-mono text-sm">x{factor.value.toFixed(2)}</span>
          </div>
          <Slider
            min={25}
            max={250}
            step={5}
            value={[Math.round(factor.value * 100)]}
            onValueChange={([v]) => onSetNeuron(factor.key, v / 100)}
          />
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Learned: x{factor.learned.toFixed(2)}</span>
            {factor.manual && (
              <Button size="sm" variant="ghost" onClick={() => onSetNeuron(factor.key, null)}>
                Back to learned
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
