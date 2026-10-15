'use client';

/**
 * The create-project flow.
 *
 * Three steps, each of which cannot be skipped: pick a source, configure the
 * run, then start it. The project row is created *before* the upload so a
 * failed upload leaves a recoverable draft rather than an orphaned file.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, ArrowRight, Check, FileVideo, Link2, Radio, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { AnimatePresence, motion } from 'motion/react';
import AnimatedTabs from '@/components/smoothui/animated-tabs';
import SiriOrb from '@/components/smoothui/siri-orb';
import { BorderBeam } from '@/components/magicui/border-beam';
import { BlurFade } from '@/components/magicui/blur-fade';
import { PageHeader } from '@/components/common/page-header';
import { InlineError } from '@/components/common/error-state';
import { Dropzone } from '@/features/upload/dropzone';
import { ProcessingOptionsForm } from './processing-options-form';
import { api, ApiError, describeError, uploadFile } from '@/lib/client/api';
import { useAsync } from '@/hooks/use-async';
import { cn, formatBytes } from '@/lib/utils';
import { DEFAULT_PROCESSING_OPTIONS, type ProcessingOptions } from '@/types';
import { parseVodUrl, VOD_PLATFORM_LABELS } from '@/vod/url';
import type { VodMode } from '@/vod/types';
import { VodSourcePanel, VOD_MODES } from '@/features/vod/vod-source-panel';
import { PlatformMark } from '@/features/vod/platform-mark';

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
    return 'Imported video';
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
      setFailure({ title: 'Invalid URL', message: 'Enter a full http or https link to a video file.' });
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
    setName((current) => current || `${VOD_PLATFORM_LABELS[ref.platform]} VOD${ref.channel ? ` — ${ref.channel}` : ''}`);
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
        name: name.trim() || 'Untitled project',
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
        toast.success('Analysis started', { description: 'You can follow every step from the project page.' });
        router.push(`/projects/${projectId as string}`);
      },
      onError: (err) => {
        setUploadState('idle');
        setUploadProgress(0);
        if (err instanceof ApiError && err.code === 'cancelled') {
          toast.info('Upload cancelled.');
          return;
        }
        setFailure(describeError(err));
      },
    },
  );

  const busy = uploadState !== 'idle';
  const hasSource = chosen === 'vod' ? Boolean(parseVodUrl(vodUrl)) : Boolean(file) || importUrl.trim().length > 0;
  const vodRef = chosen === 'vod' ? parseVodUrl(vodUrl) : null;

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <BlurFade>
      <PageHeader
        title="Transform your long videos into viral clips"
        description="Upload a file or paste a direct link, choose how you want it analysed, and ClipForge takes it from there."
      />
      </BlurFade>

      <Stepper step={step} hasSource={hasSource} />

      {step === 'source' ? (
        <Card>
          <CardContent className="space-y-5 p-5">
            <AnimatedTabs
              variant="segment"
              className="w-fit [&_button]:whitespace-nowrap"
              layoutId="source-tabs"
              activeTab={sourceTab}
              onChange={(id) => setSourceTab(id as 'upload' | 'url' | 'vod')}
              tabs={[
                { id: 'upload', label: 'Upload file', icon: <FileVideo className="size-4" /> },
                { id: 'url', label: 'From a link', icon: <Link2 className="size-4" /> },
                { id: 'vod', label: 'Live VOD', icon: <Radio className="size-4" /> },
              ]}
            />

            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={sourceTab}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
              >
                {sourceTab === 'upload' ? (
                  <Dropzone onFile={pickFile} maxBytes={limits.maxUploadBytes} />
                ) : sourceTab === 'vod' ? (
                  <VodSourcePanel
                    url={vodUrl}
                    onUrlChange={setVodUrl}
                    mode={vodMode}
                    onModeChange={setVodMode}
                    onContinue={submitVod}
                  />
                ) : (
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="import-url">Video link</Label>
                      <div className="flex gap-2">
                        <Input
                          id="import-url"
                          value={importUrl}
                          onChange={(e) => setImportUrl(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && submitUrl()}
                          placeholder="https://youtube.com/watch?v=… or https://example.com/talk.mp4"
                          inputMode="url"
                        />
                        <Button onClick={submitUrl} disabled={!importUrl.trim()}>
                          Continue
                        </Button>
                      </div>
                    </div>

                    <div className="flex gap-2.5 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
                      <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                      <p>
                        YouTube, Vimeo, TikTok and similar links work, as does a link straight to a video file.
                        A Twitch or Kick past broadcast goes to the Live VOD tab. Import content you own or have the
                        rights to use.
                      </p>
                    </div>

                    {failure && <InlineError message={failure.message} />}
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {/* Chosen source */}
          <Card>
            <CardContent className="flex items-center gap-3 p-4">
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                {vodRef ? (
                  <PlatformMark platform={vodRef.platform} className="size-6" />
                ) : file ? (
                  <FileVideo className="size-4" />
                ) : (
                  <Link2 className="size-4" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{vodRef ? vodUrl : file ? file.name : importUrl}</p>
                <p className="text-xs text-muted-foreground">
                  {vodRef
                    ? `${VOD_PLATFORM_LABELS[vodRef.platform]} VOD → ${VOD_MODES.find((m) => m.value === vodMode)!.title}. Chat and audio are read first; only the moments are downloaded.`
                    : file
                      ? formatBytes(file.size)
                      : 'Will be downloaded by the server'}
                </p>
              </div>
              {!busy && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => {
                    setFile(null);
                    setImportUrl('');
                    setChosen(null);
                    setStep('source');
                  }}
                  aria-label="Choose a different source"
                >
                  <X className="size-4" />
                </Button>
              )}
            </CardContent>
          </Card>

          {/* Details */}
          <Card>
            <CardContent className="space-y-4 p-5">
              <div className="space-y-1.5">
                <Label htmlFor="project-name">Project name</Label>
                <Input
                  id="project-name"
                  value={name}
                  onChange={(e) => {
                    nameEdited.current = true;
                    setName(e.target.value);
                  }}
                  placeholder="Episode 42 — the pricing conversation"
                  maxLength={120}
                  disabled={busy}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="project-description">Description (optional)</Label>
                <Textarea
                  id="project-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Anything that helps you find this later."
                  maxLength={1000}
                  rows={2}
                  disabled={busy}
                />
              </div>
            </CardContent>
          </Card>

          {chosen === 'vod' && (
            <Card>
              <CardContent className="space-y-3 p-5">
                <p className="text-sm font-medium">Cut it into</p>
                <AnimatedTabs
                  variant="segment"
                  className="w-fit [&_button]:whitespace-nowrap"
                  layoutId="vod-mode-tabs"
                  activeTab={vodMode}
                  onChange={(id) => chooseVodMode(id as VodMode)}
                  tabs={VOD_MODES.map((m) => ({ id: m.value, label: m.title, icon: <m.icon className="size-4" /> }))}
                />
                <p className="text-xs text-muted-foreground">{VOD_MODES.find((m) => m.value === vodMode)!.note}</p>
              </CardContent>
            </Card>
          )}

          <ProcessingOptionsForm
            value={options}
            onChange={setOptions}
            disabled={busy}
            vodMode={chosen === 'vod' ? vodMode : null}
          />

          {failure && (
            <div className="rounded-lg border border-destructive/25 bg-destructive/10 p-4">
              <p className="text-sm font-medium text-destructive">{failure.title}</p>
              <p className="mt-1 text-sm text-muted-foreground">{failure.message}</p>
              {failure.action && <p className="mt-1 text-sm text-muted-foreground">{failure.action}</p>}
            </div>
          )}

          {busy && (
            <Card className="relative overflow-hidden">
              <BorderBeam size={100} duration={4} colorFrom="hsl(var(--foreground))" colorTo="hsl(var(--muted-foreground) / 0.4)" />
              <CardContent className="space-y-3 p-5">
                <div className="flex items-center justify-between text-sm">
                  <span className="inline-flex items-center gap-2 font-medium">
                    <SiriOrb size="20px" />
                    {uploadState === 'creating' && 'Creating project…'}
                    {uploadState === 'uploading' &&
                      (chosen === 'vod' ? 'Reading the VOD’s details…' : file ? 'Uploading video…' : 'Downloading from URL…')}
                    {uploadState === 'starting' && 'Queueing analysis…'}
                  </span>
                  {uploadState === 'uploading' && file && (
                    <span className="tabular text-muted-foreground">{Math.round(uploadProgress)}%</span>
                  )}
                </div>
                <Progress
                  value={uploadProgress}
                  indeterminate={uploadState !== 'uploading' || !file}
                />
                {uploadState === 'uploading' && (
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-muted-foreground">Keep this tab open until the upload finishes.</p>
                    <Button variant="ghost" size="sm" onClick={cancelUpload}>
                      Cancel
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          <div className="flex items-center justify-between gap-3">
            <Button variant="ghost" onClick={() => setStep('source')} disabled={busy}>
              <ArrowLeft className="size-4" />
              Back
            </Button>
            <Button
              variant="gradient"
              size="lg"
              onClick={() => void submit.run()}
              loading={busy}
              disabled={!hasSource}
            >
              <Sparkles className="size-4" />
              Start analysis
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function Stepper({ step, hasSource }: { step: Step; hasSource: boolean }) {
  const steps = [
    { key: 'source', label: 'Choose source', done: hasSource },
    { key: 'configure', label: 'Configure', done: false },
  ];

  return (
    <ol className="flex items-center gap-3" aria-label="Progress">
      {steps.map((s, i) => {
        const active = s.key === step;
        return (
          <li key={s.key} className="flex flex-1 items-center gap-3">
            <span
              className={cn(
                'grid size-7 shrink-0 place-items-center rounded-full border text-xs font-semibold transition-colors',
                active
                  ? 'border-primary bg-primary text-primary-foreground'
                  : s.done
                    ? 'border-success/40 bg-success/15 text-success'
                    : 'border-border text-muted-foreground',
              )}
              aria-current={active ? 'step' : undefined}
            >
              {s.done && !active ? <Check className="size-3.5" /> : i + 1}
            </span>
            <span className={cn('text-sm font-medium', active ? 'text-foreground' : 'text-muted-foreground')}>
              {s.label}
            </span>
            {i < steps.length - 1 && (
              <span className="relative h-0.5 flex-1 overflow-hidden rounded-full bg-border" aria-hidden>
                {/* Fills in as the first step is completed. */}
                <motion.span
                  className="absolute inset-y-0 left-0 w-full origin-left bg-brand-gradient"
                  initial={false}
                  animate={{ scaleX: step === 'configure' ? 1 : s.done ? 0.5 : 0 }}
                  transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                />
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
