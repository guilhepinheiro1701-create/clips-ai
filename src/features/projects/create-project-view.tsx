'use client';

/**
 * A new project: pick the video, look over how it will be cut, start.
 * The project row is created *before* the upload so a
 * failed upload leaves a recoverable draft rather than an orphaned file.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, FileVideo, Link2, Radio, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import { InlineError } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Gem, Labelled, Panel, Pip, Segments } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Dropzone } from '@/features/upload/dropzone';
import { VodSourcePanel, VOD_MODES } from '@/features/vod/vod-source-panel';
import { useAsync } from '@/hooks/use-async';
import { api, ApiError, describeError, uploadFile } from '@/lib/client/api';
import { formatBytes } from '@/lib/utils';
import { DEFAULT_PROCESSING_OPTIONS, type ProcessingOptions } from '@/types';
import type { VodMode } from '@/vod/types';
import { parseVodUrl, VOD_PLATFORM_LABELS } from '@/vod/url';
import { ProcessingOptionsForm } from './processing-options-form';

type Step = 'source' | 'configure';

/** null = no limit (the default: ClipForge has no plans or quotas). */
interface Limits {
  maxUploadBytes: number | null;
  maxVideoDurationSec: number | null;
}

export function CreateProjectView() {
  const router = useRouter();
  const [step, setStep] = useState<Step>('source');
  const [limits, setLimits] = useState<Limits>({ maxUploadBytes: null, maxVideoDurationSec: null });

  const [file, setFile] = useState<File | null>(null);
  const [importUrl, setImportUrl] = useState('');
  const [sourceTab, setSourceTab] = useState<'upload' | 'url' | 'vod'>('upload');
  const [vodUrl, setVodUrl] = useState('');
  const [vodMode, setVodMode] = useState<VodMode>('shorts');
  // Which source the configure step is for: the tab can change under it.
  const [chosen, setChosen] = useState<'file' | 'url' | 'vod' | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [options, setOptions] = useState<ProcessingOptions>(DEFAULT_PROCESSING_OPTIONS);

  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadState, setUploadState] = useState<'idle' | 'creating' | 'uploading' | 'starting'>('idle');
  const [failure, setFailure] = useState<{ title: string; message: string; action?: string } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  /** Whether the user typed a project name, so an import does not overwrite it. */
  const nameEdited = useRef(false);
  const projectIdRef = useRef<string | null>(null);

  useEffect(() => {
    void api
      .get<{ limits: Limits; capabilities: { demoMode: boolean } }>('/api/capabilities')
      .then((data) => setLimits(data.limits))
      .catch(() => {
        // Defaults are already sensible; a failed probe should not block upload.
      });
  }, []);

  // Load the user's saved defaults so the form starts where they left it.
  useEffect(() => {
    void api
      .get<{ settings: { defaultLanguage: string; defaultAspect: string; defaultClipCount: string; defaultDuration: string; autoApplyBrandKit: boolean } }>('/api/settings')
      .then(({ settings }) => {
        setOptions((prev) => ({
          ...prev,
          language: settings.defaultLanguage,
          aspectRatio: settings.defaultAspect as ProcessingOptions['aspectRatio'],
          clipCount: settings.defaultClipCount as ProcessingOptions['clipCount'],
          durationPreset: settings.defaultDuration as ProcessingOptions['durationPreset'],
          applyBrandKit: settings.autoApplyBrandKit,
        }));
      })
      .catch(() => {});
  }, []);

  // Warn before navigating away mid-upload.
  useEffect(() => {
    if (uploadState !== 'uploading') return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [uploadState]);

  const pickFile = useCallback((picked: File) => {
    setFile(picked);
    setImportUrl('');
    setChosen('file');
    setFailure(null);
    // Seed the project name from the filename — it is almost always right.
    setName((current) => current || picked.name.replace(/\.[^.]+$/, '').slice(0, 120));
    setStep('configure');
  }, []);

  /**
   * A readable project name from a link.
   *
   * Only a path segment that looks like a filename is used: a YouTube link
   * ends in "/watch", which produced projects called "watch". The real title
   * arrives with the import and can be edited here before that.
   */
  const nameFromUrl = (parsed: URL): string => {
    const last = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() ?? '');
    if (/\.[a-z0-9]{2,5}$/i.test(last)) return last.replace(/\.[^.]+$/, '').slice(0, 120);
    return 'Vídeo importado';
  };

  const submitUrl = useCallback(() => {
    const trimmed = importUrl.trim();
    if (!trimmed) return;
    // A stream VOD pasted here goes to the VOD tab: it needs a mode, and a
    // different import.
    if (parseVodUrl(trimmed)) {
      setVodUrl(trimmed);
      setImportUrl('');
      setSourceTab('vod');
      setFailure(null);
      return;
    }
    try {
      const parsed = new URL(trimmed);
      if (!/^https?:$/.test(parsed.protocol)) throw new Error('protocol');
      setFile(null);
      setFailure(null);
      setChosen('url');
      setName((current) => current || nameFromUrl(parsed));
      setStep('configure');
    } catch {
      setFailure({ title: 'Link inválido', message: 'Cole o link completo, com http ou https.' });
    }
  }, [importUrl]);

  /** Shorts go vertical, long videos stay horizontal; the user can still change it. */
  const chooseVodMode = useCallback((mode: VodMode) => {
    setVodMode(mode);
    setOptions((prev) => ({
      ...prev,
      aspectRatio: mode === 'long' ? '16:9' : '9:16',
      longDurationPreset: prev.longDurationPreset ?? '10-30',
    }));
  }, []);

  const submitVod = useCallback(() => {
    const ref = parseVodUrl(vodUrl);
    if (!ref) return;
    setFile(null);
    setFailure(null);
    setChosen('vod');
    chooseVodMode(vodMode);
    setName((current) => current || `Live${ref.channel ? ` de ${ref.channel}` : ''} na ${VOD_PLATFORM_LABELS[ref.platform]}`);
    setStep('configure');
  }, [vodUrl, vodMode, chooseVodMode]);

  const cancelUpload = useCallback(() => {
    abortRef.current?.abort();
    setUploadState('idle');
    setUploadProgress(0);
  }, []);

  const submit = useAsync(
    async () => {
      setFailure(null);

      // 1. Create the project row.
      setUploadState('creating');
      const created = await api.post<{ project: { id: string } }>('/api/projects', {
        name: name.trim() || 'Projeto sem nome',
        description: description.trim() || undefined,
        options: {
          language: options.language,
          clipCount: options.clipCount,
          durationPreset: options.durationPreset,
          aspectRatio: options.aspectRatio,
          captionPreset: options.captionPreset,
          intensity: options.intensity,
          focus: options.focus,
          weights: options.weights,
          applyBrandKit: options.applyBrandKit,
          ...(chosen === 'vod' ? { longDurationPreset: options.longDurationPreset ?? '10-30' } : {}),
        },
      });
      const projectId = created.project.id;
      projectIdRef.current = projectId;

      // 2. Attach the media.
      setUploadState('uploading');
      setUploadProgress(0);
      const controller = new AbortController();
      abortRef.current = controller;

      if (chosen === 'file' && file) {
        await uploadFile(`/api/projects/${projectId}/upload`, file, {
          signal: controller.signal,
          onProgress: (fraction) => setUploadProgress(fraction * 100),
        });
      } else if (chosen === 'vod') {
        // Only the VOD's details are read now; the worker reads the stream.
        const imported = await api.post<{ source: { title: string } }>(
          `/api/projects/${projectId}/import`,
          { url: vodUrl.trim(), vodMode },
          { signal: controller.signal, timeoutMs: 3 * 60_000 },
        );
        // Name the project after the broadcast unless the user named it.
        if (!nameEdited.current && imported.source?.title) {
          await api.patch(`/api/projects/${projectId}`, { name: imported.source.title.slice(0, 120) }).catch(() => {});
        }
        setUploadProgress(100);
      } else {
        await api.post(
          `/api/projects/${projectId}/import`,
          { url: importUrl.trim() },
          { signal: controller.signal, timeoutMs: 10 * 60_000 },
        );
        setUploadProgress(100);
      }

      // 3. Queue the pipeline.
      setUploadState('starting');
      await api.post(`/api/projects/${projectId}/process`);

      return projectId;
    },
    {
      toastOnError: false,
      onSuccess: (projectId) => {
        toast.success('Análise começou', { description: 'Dá para acompanhar cada etapa na página do projeto.' });
        router.push(`/projects/${projectId as string}`);
      },
      onError: (err) => {
        setUploadState('idle');
        setUploadProgress(0);
        if (err instanceof ApiError && err.code === 'cancelled') {
          toast.info('Envio cancelado');
          return;
        }
        setFailure(describeError(err));
      },
    },
  );

  const busy = uploadState !== 'idle';
  const hasSource = chosen === 'vod' ? Boolean(parseVodUrl(vodUrl)) : Boolean(file) || importUrl.trim().length > 0;
  const vodRef = chosen === 'vod' ? parseVodUrl(vodUrl) : null;

  const doing =
    uploadState === 'creating' ? 'Criando o projeto'
    : uploadState === 'starting' ? 'Pondo a análise na fila'
    : chosen === 'vod' ? 'Lendo os dados da live'
    : file ? 'Enviando o vídeo'
    : 'Baixando do link';

  if (step === 'source') {
    return (
      <div className="mx-auto max-w-3xl space-y-7">
        <div className="flex flex-col items-center pt-2 text-center">
          <Pip size={104} />
          <h1 className="mt-4 text-[30px] font-semibold leading-9 tracking-[-0.028em]">O que vamos cortar?</h1>
          <p className="mt-1.5 text-base text-muted-foreground">Um vídeo longo entra, os clipes saem prontos.</p>
        </div>
        <Segments
          label="De onde vem o vídeo" value={sourceTab} onChange={(v) => { setSourceTab(v); setFailure(null); }} className="mx-auto"
          options={[{ value: 'upload', label: 'Arquivo', icon: FileVideo }, { value: 'url', label: 'Link', icon: Link2 }, { value: 'vod', label: 'Live', icon: Radio }]}
        />
        {sourceTab === 'upload' ? (
          <Dropzone onFile={pickFile} maxBytes={limits.maxUploadBytes} />
        ) : sourceTab === 'vod' ? (
          <VodSourcePanel url={vodUrl} onUrlChange={setVodUrl} mode={vodMode} onModeChange={setVodMode} onContinue={submitVod} />
        ) : (
          <div className="glass space-y-4 p-5">
            <Labelled label="Link do vídeo" htmlFor="import-url" hint="YouTube, Vimeo, TikTok e parecidos, ou um link direto para o arquivo. Use só o que é seu ou que você pode usar.">
              <Input
                id="import-url" value={importUrl} onChange={(e) => setImportUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submitUrl()}
                placeholder="https://youtube.com/watch?v=…" inputMode="url"
              />
            </Labelled>
            {failure && <InlineError message={failure.message} />}
            <Button size="lg" className="w-full" onClick={submitUrl} disabled={!importUrl.trim()}>Continuar</Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-7">
      <div>
        <Button variant="ghost" size="sm" className="-ml-2 mb-2 text-muted-foreground" onClick={() => setStep('source')} disabled={busy}><ArrowLeft /> Trocar o vídeo</Button>
        <PageHeader title="Como cortar" description="Já dá para começar assim. Mude só o que quiser." />
      </div>

      <div className="glass flex items-center gap-4 p-[18px]">
        <Gem icon={vodRef ? Radio : file ? FileVideo : Link2} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[17px] font-medium leading-[23px]">{vodRef ? vodUrl : file ? file.name : importUrl}</p>
          <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">
            {vodRef ? `${VOD_PLATFORM_LABELS[vodRef.platform]}. Chat e áudio são lidos antes; só os momentos são baixados.` : file ? formatBytes(file.size) : 'O servidor baixa sozinho'}
          </p>
        </div>
        {!busy && (
          <Button variant="secondary" size="icon-sm" aria-label="Escolher outro vídeo" onClick={() => { setFile(null); setImportUrl(''); setChosen(null); setStep('source'); }}><X /></Button>
        )}
      </div>

      {chosen === 'vod' && (
        <Panel title="Cortar em" className="space-y-3">
          <Segments label="Cortar em" value={vodMode} onChange={chooseVodMode} options={VOD_MODES.map((m) => ({ value: m.value, label: m.title, icon: m.icon }))} />
          <p className="px-2 text-[13px] text-muted-foreground">{VOD_MODES.find((m) => m.value === vodMode)!.note}</p>
        </Panel>
      )}

      <Panel title="Projeto" className="space-y-4">
        <Labelled label="Nome" htmlFor="project-name">
          <Input id="project-name" value={name} onChange={(e) => { nameEdited.current = true; setName(e.target.value); }} placeholder="Episódio 42" maxLength={120} disabled={busy} />
        </Labelled>
        <Labelled label="Descrição, se quiser" htmlFor="project-description">
          <Textarea id="project-description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Algo que ajude a achar depois" maxLength={1000} rows={2} className="min-h-[72px]" disabled={busy} />
        </Labelled>
      </Panel>

      <ProcessingOptionsForm value={options} onChange={setOptions} disabled={busy} vodMode={chosen === 'vod' ? vodMode : null} />

      {failure && (
        <div className="rounded-2xl bg-destructive/10 p-5" role="alert">
          <p className="text-[15px] font-medium text-destructive">{failure.title}</p>
          <p className="mt-1 text-[15px] text-muted-foreground">{failure.message}{failure.action ? ` ${failure.action}` : ''}</p>
        </div>
      )}

      <div className="sticky bottom-4 z-10">
        {busy ? (
          <div className="glass-float space-y-3 rounded-2xl p-5">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[15px] font-medium">{doing}{uploadState === 'uploading' && file ? <span className="tabular-nums text-muted-foreground"> · {Math.round(uploadProgress)}%</span> : null}</p>
              {uploadState === 'uploading' && <Button variant="ghost" size="sm" onClick={cancelUpload}>Cancelar</Button>}
            </div>
            <Progress value={uploadProgress} indeterminate={uploadState !== 'uploading' || !file} />
            {uploadState === 'uploading' && <p className="text-[13px] text-muted-foreground">Deixe esta aba aberta até terminar.</p>}
          </div>
        ) : (
          <Button size="lg" className="w-full shadow-[0_18px_44px_-10px_rgb(0_0_0/0.8)]" onClick={() => void submit.run()} disabled={!hasSource}><Sparkles /> Começar a análise</Button>
        )}
      </div>
    </div>
  );
}
