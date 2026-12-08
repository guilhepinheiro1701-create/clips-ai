'use client';

/**
 * Aprendizado: learning presets. Each preset collects examples of the clips
 * the owner wants (or wants to avoid) — links to shorts or long videos, or
 * text — and the AI turns them into "neurons": one multiplier per score
 * factor, used when a project picks the preset. See services/learning.ts.
 */
import { useCallback, useEffect, useState } from 'react';
import { Brain, FileVideo, Link2, Plus, RefreshCw, Sparkles, Trash2, Type } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState } from '@/components/common/empty-state';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { api } from '@/lib/client/api';
import { useAsync } from '@/hooks/use-async';
import { cn } from '@/lib/utils';
import { NetworkView, type NetExample, type NetFactor } from './network-view';
import { ParamsCard } from './params-card';
import type { PresetParams } from '@/lib/preset-params';

interface PresetSummary {
  id: string;
  name: string;
  kind: string;
  summary: string | null;
  counts: { want: number; avoid: number; pending: number };
}

interface Preset {
  id: string;
  name: string;
  kind: string;
  summary: string | null;
  params: PresetParams;
  factors: NetFactor[];
  examples: Array<
    NetExample & { type: string; sourceUrl: string | null; excerpt: string | null; error: string | null; createdAt: string }
  >;
}

const KINDS = [
  { value: 'shorts', label: 'Shorts' },
  { value: 'long', label: 'Long videos' },
  { value: 'any', label: 'Any' },
];

export function LearningView() {
  const [presets, setPresets] = useState<PresetSummary[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState('shorts');

  const load = useCallback(async () => {
    const r = await api.get<{ profiles: PresetSummary[] }>('/api/learning');
    setPresets(r.profiles);
    setOpenId((id) => id ?? r.profiles[0]?.id ?? null);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const create = useAsync(() => api.post<{ profile: { id: string } }>('/api/learning', { name: newName, kind: newKind }), {
    successMessage: 'Preset created. Add examples to teach it.',
    onSuccess: (r) => {
      setNewName('');
      setOpenId((r as { profile: { id: string } }).profile.id);
      void load();
    },
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Aprendizado"
        description="Teach ClipForge the clips you want. Each preset learns from your examples and can be chosen for a project."
      />

      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <div className="space-y-3">
          <Card>
            <CardContent className="space-y-3 pt-6">
              <Label htmlFor="preset-name">New preset</Label>
              <Input id="preset-name" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Funny moments" maxLength={80} />
              <ToggleGroup type="single" value={newKind} onValueChange={(v) => v && setNewKind(v)} className="w-full">
                {KINDS.map((k) => (
                  <ToggleGroupItem key={k.value} value={k.value} className="flex-1 text-xs">
                    {k.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <Button className="w-full" disabled={!newName.trim() || create.pending} onClick={() => void create.run()}>
                <Plus className="size-4" />
                Create
              </Button>
            </CardContent>
          </Card>
          {presets === null &&
            [0, 1, 2].map((i) => <Skeleton key={i} className="h-[66px] rounded-lg" />)}
          {presets?.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setOpenId(p.id)}
              aria-current={openId === p.id ? 'true' : undefined}
              className={cn(
                'w-full rounded-lg border border-border p-3 text-left transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                openId === p.id && 'border-foreground/30 bg-accent',
              )}
            >
              <div className="flex items-center gap-2 font-medium">
                <span className="grid size-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                  <Brain className="size-3.5" />
                </span>
                <span className="truncate">{p.name}</span>
                {p.counts.pending > 0 && <Spinner className="ml-auto size-3.5 text-muted-foreground" aria-label="Learning" />}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                <span>{KINDS.find((k) => k.value === p.kind)?.label}</span>
                <span aria-hidden>·</span>
                <span>
                  <AnimatedNumber value={p.counts.want} className="text-foreground" /> to follow
                </span>
                <span aria-hidden>·</span>
                <span>
                  <AnimatedNumber value={p.counts.avoid} className="text-foreground" /> to avoid
                </span>
              </div>
            </button>
          ))}
        </div>

        {openId ? (
          <PresetPanel key={openId} id={openId} onChanged={load} onDeleted={() => { setOpenId(null); void load(); }} />
        ) : presets?.length === 0 ? (
          <EmptyState
            icon={Sparkles}
            title="Teach ClipForge your taste"
            description={
              <>
                Name a preset on the left, then give it examples: links or files of clips you want more of, and of clips to
                avoid. The AI rates each one on the same signals clips are scored on and learns how much each should count.
              </>
            }
            className="min-h-[320px]"
          />
        ) : null}
      </div>
    </div>
  );
}

function PresetPanel({ id, onChanged, onDeleted }: { id: string; onChanged: () => void; onDeleted: () => void }) {
  const [preset, setPreset] = useState<Preset | null>(null);
  const [mode, setMode] = useState<'url' | 'text' | 'file'>('url');
  const [file, setFile] = useState<File | null>(null);
  const [label, setLabel] = useState<'want' | 'avoid'>('want');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');

  const load = useCallback(async () => {
    const r = await api.get<{ preset: Preset }>(`/api/learning/${id}`);
    setPreset(r.preset);
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  // While examples are being learned, look again every few seconds.
  const busy = preset?.examples.some((e) => e.status === 'pending' || e.status === 'analyzing' || e.status === 'uploading');
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void load().then(onChanged), 5000);
    return () => clearInterval(t);
  }, [busy, load, onChanged]);

  const add = useAsync(
    async () => {
      if (mode !== 'file') {
        return api.post(`/api/learning/${id}/examples`, mode === 'url' ? { type: 'url', label, url } : { type: 'text', label, text });
      }
      if (!file) throw new Error('Choose a video file.');
      // The file itself is the body: streamed to the server, not wrapped in a form.
      const res = await fetch(`/api/learning/${id}/examples/file?name=${encodeURIComponent(file.name)}&label=${label}`, {
        method: 'POST',
        headers: { 'content-type': file.type || 'video/mp4' },
        body: file,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? `Upload failed (${res.status}).`);
      }
      setFile(null);
      return res.json();
    },
    {
      successMessage: 'Added. It is being learned in the background.',
      onSuccess: () => {
        setUrl('');
        setText('');
        void load();
        onChanged();
      },
    },
  );

  const setNeuron = useCallback(
    async (factor: string, value: number | null) => {
      setPreset((p) =>
        p
          ? {
              ...p,
              factors: p.factors.map((f) =>
                f.key === factor ? { ...f, value: value ?? f.learned, manual: value !== null } : f,
              ),
            }
          : p,
      );
      const r = await api.patch<{ preset: Preset }>(`/api/learning/${id}`, { overrides: { [factor]: value } });
      setPreset(r.preset);
    },
    [id],
  );

  const [confirmDelete, setConfirmDelete] = useState(false);
  const remove = useAsync(() => api.delete(`/api/learning/${id}`), {
    successMessage: 'Preset deleted.',
    onSuccess: () => {
      setConfirmDelete(false);
      onDeleted();
    },
  });

  if (!preset) return <Skeleton className="h-64 rounded-xl" />;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4 pb-4">
          <div>
            <CardTitle>{preset.name}</CardTitle>
            <CardDescription className="mt-1">
              {preset.summary ?? 'Add a few examples: the AI watches them and writes here what this preset is after.'}
            </CardDescription>
          </div>
          <Button size="icon-sm" variant="ghost" onClick={() => setConfirmDelete(true)} aria-label={`Delete preset ${preset.name}`}>
            <Trash2 className="size-4" />
          </Button>
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={`Delete "${preset.name}"?`}
            description="Its examples and learned weights are removed. Projects that used it keep the clips they already have."
            confirmLabel="Delete preset"
            destructive
            loading={remove.pending}
            onConfirm={() => void remove.run()}
          />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <ToggleGroup type="single" value={mode} onValueChange={(v) => v && setMode(v as 'url' | 'text' | 'file')}>
              <ToggleGroupItem value="url" className="text-xs">
                <Link2 className="size-3.5" /> Link
              </ToggleGroupItem>
              <ToggleGroupItem value="file" className="text-xs">
                <FileVideo className="size-3.5" /> File
              </ToggleGroupItem>
              <ToggleGroupItem value="text" className="text-xs">
                <Type className="size-3.5" /> Text
              </ToggleGroupItem>
            </ToggleGroup>
            <ToggleGroup type="single" value={label} onValueChange={(v) => v && setLabel(v as 'want' | 'avoid')}>
              <ToggleGroupItem value="want" className="text-xs">
                I want clips like this
              </ToggleGroupItem>
              <ToggleGroupItem value="avoid" className="text-xs">
                Avoid this
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          {mode === 'file' ? (
            <Input type="file" accept="video/*,audio/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          ) : mode === 'url' ? (
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="A short, a clip or a long video (YouTube, TikTok, Twitch, Kick…)"
            />
          ) : (
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              placeholder="Describe the clips you want, or paste a script or a transcript."
              className="flex w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
          )}
          <Button
            disabled={add.pending || (mode === 'file' ? !file : mode === 'url' ? !url.trim() : text.trim().length < 20)}
            onClick={() => void add.run()}
          >
            <Plus className="size-4" />
            Add example
          </Button>
          <p className="text-xs text-muted-foreground">
            A link is downloaded on this server (audio only, the first 20 minutes), transcribed, and rated by the AI on the same
            factors clips are scored on. Keep adding over time: the preset keeps learning.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-4">
          <CardTitle>Neural network</CardTitle>
          <CardDescription>
            Each input neuron is a score factor; its weight is how much it counts in projects that use this preset (x1 = as
            set in the project). Learned from your examples, and yours to change.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <NetworkView factors={preset.factors} examples={preset.examples} onSetNeuron={(f, v) => void setNeuron(f, v)} />
          <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
            {preset.factors.map((f) => (
              <div key={f.key} className="space-y-1.5">
                <div className="flex items-center justify-between text-sm">
                  <span>
                    {f.label}
                    {f.manual && <Badge variant="secondary" className="ml-2 text-[10px]">manual</Badge>}
                  </span>
                  <AnimatedNumber
                    value={f.value}
                    decimals={2}
                    prefix="×"
                    className={cn('font-mono text-xs', f.value > 1.05 ? 'text-emerald-500' : f.value < 0.95 ? 'text-rose-500' : 'text-muted-foreground')}
                  />
                </div>
                <Slider min={25} max={250} step={5} value={[Math.round(f.value * 100)]} onValueChange={([v]) => void setNeuron(f.key, v / 100)} />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <ParamsCard
        key={preset.id}
        presetId={id}
        kind={preset.kind}
        params={preset.params ?? {}}
        onSaved={(params) => setPreset((p) => (p ? { ...p, params } : p))}
      />

      <Card>
        <CardHeader className="pb-4">
          <CardTitle>Examples</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {preset.examples.length === 0 && (
            <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              No examples yet. Add one above: the more you give it, the better it gets.
            </p>
          )}
          {preset.examples.map((e) => (
            <ExampleRow key={e.id} presetId={id} example={e} onChanged={() => { void load(); onChanged(); }} />
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function ExampleRow({ presetId, example, onChanged }: { presetId: string; example: Preset['examples'][number]; onChanged: () => void }) {
  const remove = useAsync(() => api.delete(`/api/learning/${presetId}/examples/${example.id}`), { onSuccess: onChanged });
  const retry = useAsync(() => api.post(`/api/learning/${presetId}/examples/${example.id}`), { onSuccess: onChanged });
  const status =
    example.status === 'ready'
      ? null
      : example.status === 'failed'
        ? 'Failed'
        : example.status === 'analyzing'
          ? 'Learning…'
          : example.status === 'uploading'
            ? 'Uploading…'
            : 'Waiting';
  return (
    <div className="flex items-start gap-3 rounded-lg border border-border p-3 transition-colors hover:bg-accent/30">
      <Badge variant={example.label === 'avoid' ? 'destructive' : 'secondary'}>{example.label === 'avoid' ? 'Avoid' : 'Want'}</Badge>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="truncate text-sm font-medium">{example.title ?? example.sourceUrl ?? 'Text'}</div>
        {example.excerpt && <p className="line-clamp-2 text-xs text-muted-foreground">{example.excerpt}</p>}
        {status && (
          <p className={cn('flex items-center gap-1.5 text-xs', example.status === 'failed' ? 'text-destructive' : 'text-muted-foreground')}>
            {example.status !== 'failed' && <Spinner className="size-3" aria-hidden />}
            {status}
            {example.error ? `: ${example.error}` : ''}
          </p>
        )}
        {!status && example.error && <p className="text-xs text-muted-foreground">{example.error}</p>}
      </div>
      {(example.status === 'failed' || (example.status === 'ready' && !example.factors)) && (
        <Button size="icon" variant="ghost" onClick={() => void retry.run()} disabled={retry.pending} title="Try again" aria-label="Try again">
          <RefreshCw className="size-4" />
        </Button>
      )}
      <Button size="icon" variant="ghost" onClick={() => void remove.run()} disabled={remove.pending} title="Remove" aria-label="Remove example">
        <Trash2 className="size-4" />
      </Button>
    </div>
  );
}
