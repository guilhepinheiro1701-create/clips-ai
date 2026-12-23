'use client';

/**
 * Aprendizado: presets the AI learns the owner's taste from. Each collects
 * examples to follow or avoid (links, files, text); the AI turns them into
 * "neurons", one multiplier per score factor. See services/learning.ts.
 */
import { useCallback, useEffect, useState } from 'react';
import { Brain, FileVideo, Link2, Plus, RefreshCw, Trash2, Type } from 'lucide-react';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Gem, Labelled, Panel, Row, Segments, Status } from '@/components/glass';
import { Slide } from '@/components/glass/controls';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { useAsync } from '@/hooks/use-async';
import { api, describeError } from '@/lib/client/api';
import type { PresetParams } from '@/lib/preset-params';
import { count, factorWord } from '@/lib/words';
import { NetworkView, times, type NetExample, type NetFactor } from './network-view';
import { ParamsCard } from './params-card';

interface PresetSummary { id: string; name: string; kind: string; summary: string | null; counts: { want: number; avoid: number; pending: number } }
type Example = NetExample & { type: string; sourceUrl: string | null; excerpt: string | null; error: string | null; createdAt: string };
interface Preset { id: string; name: string; kind: string; summary: string | null; params: PresetParams; factors: NetFactor[]; examples: Example[] }

const KINDS = [{ value: 'shorts', label: 'Clipes' }, { value: 'long', label: 'Vídeos longos' }, { value: 'any', label: 'Os dois' }];
const WAITING: Record<string, string> = { pending: 'Na fila', analyzing: 'Aprendendo', uploading: 'Enviando' };

export function LearningView() {
  const [presets, setPresets] = useState<PresetSummary[] | null>(null);
  const [problem, setProblem] = useState<{ title: string; message: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.get<{ profiles: PresetSummary[] }>('/api/learning');
      setProblem(null);
      setPresets(r.profiles);
      setOpen((id) => id ?? r.profiles[0]?.id ?? null);
    } catch (err) {
      setProblem(describeError(err));
    }
  }, []);
  useEffect(() => void load(), [load]);

  if (problem && !presets) return <ErrorState title={problem.title} message={problem.message} onRetry={() => void load()} />;
  return (
    <div className="space-y-7">
      <PageHeader title="Aprendizado" description="Mostre exemplos do que você gosta. A IA aprende e escolhe os clipes do seu jeito." actions={<Button onClick={() => setAdding(true)}><Plus /> Novo preset</Button>} />
      {!presets ? <Skeleton className="h-96 rounded-2xl" /> : presets.length === 0 ? (
        <Panel><EmptyState icon={Brain} title="Ensine o seu gosto" description="Crie um preset e dê exemplos: links, arquivos ou textos de clipes que você quer, e dos que quer evitar." action={<Button size="lg" onClick={() => setAdding(true)}><Plus /> Criar o primeiro</Button>} /></Panel>
      ) : (
        <div className="grid items-start gap-7 lg:grid-cols-[300px_minmax(0,1fr)]">
          <Panel title="Presets" className="space-y-1 p-2.5">
            {presets.map((p) => (
              <Row
                key={p.id} active={open === p.id} onClick={() => setOpen(p.id)} lead={<Gem icon={Brain} size={38} />} title={p.name}
                detail={`${KINDS.find((k) => k.value === p.kind)?.label ?? p.kind} · ${p.counts.want} a seguir, ${p.counts.avoid} a evitar`}
                trail={p.counts.pending > 0 ? <Spinner className="size-4" aria-label="Aprendendo" /> : <span />}
              />
            ))}
          </Panel>
          {open && <PresetPanel key={open} id={open} onChanged={load} onDeleted={() => { setOpen(null); void load(); }} />}
        </div>
      )}
      <NewPreset open={adding} onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); setOpen(id); void load(); }} />
    </div>
  );
}

function NewPreset({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState('shorts');
  const create = useAsync(() => api.post<{ profile: { id: string } }>('/api/learning', { name, kind }), {
    successMessage: 'Preset criado. Agora dê exemplos.', onSuccess: (r) => { setName(''); onCreated((r as { profile: { id: string } }).profile.id); },
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Novo preset</DialogTitle><DialogDescription>Um para cada tipo de vídeo que você faz.</DialogDescription></DialogHeader>
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void create.run(); }}>
          <Labelled label="Nome" htmlFor="preset-name"><Input id="preset-name" autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Momentos engraçados" /></Labelled>
          <Segments label="Para" className="sm:w-full [&>button]:flex-1" options={KINDS} value={kind} onChange={setKind} />
          <Button type="submit" size="lg" className="w-full" loading={create.pending} disabled={!name.trim()}>Criar</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PresetPanel({ id, onChanged, onDeleted }: { id: string; onChanged: () => void; onDeleted: () => void }) {
  const [preset, setPreset] = useState<Preset | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const load = useCallback(async () => {
    try {
      setPreset((await api.get<{ preset: Preset }>(`/api/learning/${id}`)).preset);
      setProblem(null);
    } catch (err) {
      setProblem(describeError(err).message);
    }
  }, [id]);
  useEffect(() => void load(), [load]);

  // While examples are being learned, look again every few seconds.
  const busy = preset?.examples.some((e) => e.status in WAITING);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void load().then(onChanged), 5000);
    return () => clearInterval(t);
  }, [busy, load, onChanged]);

  const move = (factor: string, value: number) => setPreset((p) => p && { ...p, factors: p.factors.map((f) => (f.key === factor ? { ...f, value, manual: true } : f)) });
  const saving = useAsync(async (factor: string, value: number | null) => setPreset((await api.patch<{ preset: Preset }>(`/api/learning/${id}`, { overrides: { [factor]: value } })).preset), { onError: () => void load() });
  const remove = useAsync(() => api.delete(`/api/learning/${id}`), { successMessage: 'Preset apagado', onSuccess: () => { setAsking(false); onDeleted(); } });

  if (problem && !preset) return <ErrorState title="O preset não abriu" message={problem} onRetry={() => void load()} />;
  if (!preset) return <Skeleton className="h-96 rounded-2xl" />;
  const changed = () => { void load(); onChanged(); };
  return (
    <div className="min-w-0 space-y-7">
      <Panel title={preset.name} trailing={<Button size="icon-sm" variant="ghost" onClick={() => setAsking(true)} aria-label={`Apagar ${preset.name}`}><Trash2 /></Button>}>
        <p className="text-[15px] leading-[23px] text-foreground/85">{preset.summary ?? 'Dê alguns exemplos: a IA assiste e escreve aqui o que este preset procura.'}</p>
      </Panel>
      <AddExample id={id} onAdded={changed} />
      <Panel title="Exemplos" trailing={preset.examples.length > 0 && <span className="text-[13px] text-muted-foreground">{count(preset.examples.length, 'exemplo')}</span>} className="space-y-1 p-2.5">
        {preset.examples.length === 0 && <p className="px-3 py-8 text-center text-[15px] text-muted-foreground">Nenhum exemplo ainda. Quanto mais você der, melhor ele escolhe.</p>}
        {preset.examples.map((e) => <ExampleRow key={e.id} presetId={id} example={e} onChanged={changed} />)}
      </Panel>
      <Panel title="O que pesa na nota" className="space-y-6">
        <NetworkView factors={preset.factors} examples={preset.examples} onSetNeuron={move} onSaveNeuron={(f, v) => void saving.run(f, v)} />
        <p className="text-[13px] leading-[18px] text-muted-foreground">À esquerda, o que a IA mede. No meio, os seus exemplos. À direita, a nota. Verde pesa mais, vermelho pesa menos. Arraste para girar e toque num ponto para mudar o peso.</p>
        <div className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
          {preset.factors.map((f) => (
            <Slide
              key={f.key} label={f.manual ? `${factorWord(f.key)} · manual` : factorWord(f.key)} value={Math.round(f.value * 100)} min={25} max={250} step={5} format={(v) => times(v / 100)}
              onChange={(v) => move(f.key, v / 100)} onCommit={(v) => void saving.run(f.key, v / 100)}
            />
          ))}
        </div>
      </Panel>
      <ParamsCard key={preset.id} presetId={id} kind={preset.kind} params={preset.params ?? {}} onSaved={(params) => setPreset((p) => p && { ...p, params })} />
      <ConfirmDialog
        open={asking} onOpenChange={setAsking} title={`Apagar “${preset.name}”?`} description="Os exemplos e o que ele aprendeu somem. Os clipes já criados continuam."
        confirmLabel="Apagar" destructive loading={remove.pending} onConfirm={() => void remove.run()}
      />
    </div>
  );
}

function AddExample({ id, onAdded }: { id: string; onAdded: () => void }) {
  const [mode, setMode] = useState<'url' | 'file' | 'text'>('url');
  const [label, setLabel] = useState<'want' | 'avoid'>('want');
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const add = useAsync(async () => {
    if (mode !== 'file') return void (await api.post(`/api/learning/${id}/examples`, mode === 'url' ? { type: 'url', label, url } : { type: 'text', label, text }));
    // The file itself is the body: streamed to the server, not wrapped in a form.
    const res = await fetch(`/api/learning/${id}/examples/file?name=${encodeURIComponent(file!.name)}&label=${label}`, { method: 'POST', headers: { 'content-type': file!.type || 'video/mp4' }, body: file });
    if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message ?? `O envio falhou (${res.status}).`);
  }, { successMessage: 'A IA vai aprender com este exemplo', onSuccess: () => { setUrl(''); setText(''); setFile(null); onAdded(); } });
  const ready = mode === 'file' ? !!file : mode === 'url' ? !!url.trim() : text.trim().length >= 20;
  return (
    <Panel title="Dar um exemplo">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void add.run(); }}>
        <div className="flex flex-wrap gap-3">
          <Segments small label="Tipo" value={mode} onChange={setMode} options={[{ value: 'url', label: 'Link', icon: Link2 }, { value: 'file', label: 'Arquivo', icon: FileVideo }, { value: 'text', label: 'Texto', icon: Type }]} />
          <Segments small label="Gosto" value={label} onChange={setLabel} options={[{ value: 'want', label: 'Quero assim' }, { value: 'avoid', label: 'Evitar isto' }]} />
        </div>
        {mode === 'url' && <Input value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Link" placeholder="Link do YouTube, TikTok, Twitch, Kick…" />}
        {mode === 'file' && (
          <label className="press flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border-[1.5px] border-dashed border-foreground/20 px-4 text-[15px] hover:bg-foreground/[0.04]">
            <FileVideo className="size-5 shrink-0 text-tint" /><span className="min-w-0 truncate">{file?.name ?? 'Escolher um vídeo ou áudio'}</span>
            <input type="file" accept="video/*,audio/*" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
        )}
        {mode === 'text' && <Textarea value={text} rows={4} onChange={(e) => setText(e.target.value)} aria-label="Texto" placeholder="Descreva os clipes que você quer, ou cole um roteiro." />}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 basis-60 text-[13px] leading-[18px] text-foreground/50">De um link, o servidor ouve só os primeiros 20 minutos.</p>
          <Button type="submit" loading={add.pending} disabled={!ready}>{!add.pending && <Plus />} Adicionar</Button>
        </div>
      </form>
    </Panel>
  );
}

function ExampleRow({ presetId, example: e, onChanged }: { presetId: string; example: Example; onChanged: () => void }) {
  const remove = useAsync(() => api.delete(`/api/learning/${presetId}/examples/${e.id}`), { onSuccess: onChanged });
  const retry = useAsync(() => api.post(`/api/learning/${presetId}/examples/${e.id}`), { onSuccess: onChanged });
  const waiting = WAITING[e.status];
  const failed = e.status === 'failed';
  return (
    <div className="flex items-start gap-3 rounded-xl px-3 py-3">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="truncate text-[15px] font-medium leading-[21px]">{e.title ?? e.sourceUrl ?? 'Texto'}</p>
        {e.excerpt && <p className="line-clamp-2 text-[13px] leading-[18px] text-muted-foreground">{e.excerpt}</p>}
        <Status tone={failed ? 'bad' : waiting ? 'working' : e.label === 'avoid' ? 'warn' : 'good'}>{failed ? `Falhou${e.error ? `: ${e.error}` : ''}` : waiting ?? `${e.label === 'avoid' ? 'Evitar' : 'Quero assim'}${e.error ? ` · ${e.error}` : ''}`}</Status>
      </div>
      {(failed || (e.status === 'ready' && !e.factors)) && <Button size="icon-sm" variant="ghost" loading={retry.pending} onClick={() => void retry.run()} aria-label="Tentar de novo">{!retry.pending && <RefreshCw />}</Button>}
      <Button size="icon-sm" variant="ghost" loading={remove.pending} onClick={() => void remove.run()} aria-label="Remover o exemplo">{!remove.pending && <Trash2 />}</Button>
    </div>
  );
}
