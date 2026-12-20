'use client';

/**
 * Settings.
 *
 * Account details, the defaults used when creating a project, theme, and a
 * capability report that states exactly which providers are live — the same
 * information the demo-mode banner summarises, in full.
 */
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Check,
  Cpu,
  Database,
  HardDrive,
  LogOut,
  Link2,
  Radio,
  Mic,
  Monitor,
  Moon,
  Sparkles,
  Sun,
  User,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/error-state';
import { useTheme, type Theme } from '@/components/theme-provider';
import { api, describeError } from '@/lib/client/api';
import { useAsync } from '@/hooks/use-async';
import { cn } from '@/lib/utils';
import { LearningCard } from './learning-card';
import { EngineCard } from './engine-card';
import { CookiesCard } from './cookies-card';
import { McpCard } from './mcp-card';
import { SocialCard } from './social-card';
import { PushCard } from './push-card';
import type { Capabilities } from '@/types';

interface SettingsData {
  settings: {
    theme: string;
    defaultLanguage: string;
    defaultAspect: string;
    defaultClipCount: string;
    defaultDuration: string;
    emailNotifications: boolean;
    autoApplyBrandKit: boolean;
    autoZoom: boolean;
  };
  account: {
    id: string;
    name: string;
    email: string;
    avatarColor: string;
    createdAt: string;
  };
}

interface CapabilitiesData {
  capabilities: Capabilities;
  limits: { maxUploadBytes: number | null; maxVideoDurationSec: number | null };
}

export function SettingsView({ canSignOut }: { canSignOut: boolean }) {
  const router = useRouter();
  const { theme, setTheme } = useTheme();

  const [data, setData] = useState<SettingsData | null>(null);
  const [caps, setCaps] = useState<CapabilitiesData | null>(null);
  const [draft, setDraft] = useState<SettingsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setError(null);
      const [settings, capabilities] = await Promise.all([
        api.get<SettingsData>('/api/settings'),
        api.get<CapabilitiesData>('/api/capabilities'),
      ]);
      setData(settings);
      setDraft(settings);
      setCaps(capabilities);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = useAsync(
    async () => {
      if (!draft) return;
      return api.patch<SettingsData>('/api/settings', {
        name: draft.account.name,
        defaultLanguage: draft.settings.defaultLanguage,
        defaultAspect: draft.settings.defaultAspect,
        defaultClipCount: draft.settings.defaultClipCount,
        defaultDuration: draft.settings.defaultDuration,
        emailNotifications: draft.settings.emailNotifications,
        autoApplyBrandKit: draft.settings.autoApplyBrandKit,
        autoZoom: draft.settings.autoZoom,
      });
    },
    {
      successMessage: 'Settings saved.',
      onSuccess: (result) => {
        const next = result as SettingsData | undefined;
        if (next) {
          setData(next);
          setDraft(next);
        }
        // The shell shows the user's name — refresh the server components.
        router.refresh();
      },
    },
  );

  const signOut = useAsync(
    async () => {
      await api.post('/api/auth/logout');
    },
    {
      onSuccess: () => {
        router.push('/login');
        router.refresh();
      },
    },
  );

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <Skeleton className="h-9 w-32" />
        <Skeleton className="h-64 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }

  if (error || !draft || !data) {
    return (
      <div className="mx-auto max-w-3xl">
        <ErrorState
          title={error?.title ?? 'Could not load settings'}
          message={error?.message ?? 'Try again in a moment.'}
          onRetry={() => void load()}
        />
      </div>
    );
  }

  const dirty = JSON.stringify(draft) !== JSON.stringify(data);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title="Settings"
        description="Your account, the defaults used for new projects, and what this server can currently do."
        actions={
          <Button variant="gradient" loading={save.pending} disabled={!dirty} onClick={() => void save.run()}>
            <Check className="size-4" />
            Save changes
          </Button>
        }
      />

      {/* Account */}
      <Card>
        <CardHeader className="pb-4">
          <CardTitle className="flex items-center gap-2">
            <User className="size-4" />
            Account
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-4">
            <span
              className="grid size-12 shrink-0 place-items-center rounded-full bg-foreground text-sm font-semibold text-background"
              aria-hidden
            >
              {draft.account.name.split(' ').map((p) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{draft.account.email}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Member since {new Date(draft.account.createdAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="account-name">Display name</Label>
            <Input
              id="account-name"
              value={draft.account.name}
              onChange={(e) => setDraft({ ...draft, account: { ...draft.account, name: e.target.value } })}
              maxLength={80}
            />
          </div>
        </CardContent>
      </Card>

      {/* Appearance */}
      <Card>
        <CardHeader className="pb-4">
          <CardTitle>Appearance</CardTitle>
          <CardDescription>Applies immediately and is remembered on this device.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-3 gap-2">
            {([
              { value: 'light', label: 'Light', icon: Sun },
              { value: 'dark', label: 'Dark', icon: Moon },
              { value: 'system', label: 'System', icon: Monitor },
            ] as Array<{ value: Theme; label: string; icon: React.ComponentType<{ className?: string }> }>).map(
              ({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  onClick={() => setTheme(value)}
                  className={cn(
                    'flex flex-col items-center gap-2 rounded-lg border p-3 transition-all',
                    theme === value
                      ? 'border-primary bg-primary/5 ring-1 ring-primary/25'
                      : 'border-border hover:border-primary/40 hover:bg-accent/40',
                  )}
                  aria-pressed={theme === value}
                >
                  <Icon className="size-4" />
                  <span className="text-xs font-medium">{label}</span>
                </button>
              ),
            )}
          </div>
        </CardContent>
      </Card>

      {/* Project defaults */}
      <Card>
        <CardHeader className="pb-4">
          <CardTitle>New project defaults</CardTitle>
          <CardDescription>Pre-filled every time you create a project.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              id="default-language"
              label="Language"
              value={draft.settings.defaultLanguage}
              onChange={(v) => setDraft({ ...draft, settings: { ...draft.settings, defaultLanguage: v } })}
              options={[
                { value: 'auto', label: 'Detect automatically' },
                { value: 'en', label: 'English' },
                { value: 'pt', label: 'Portuguese' },
                { value: 'es', label: 'Spanish' },
                { value: 'fr', label: 'French' },
                { value: 'de', label: 'German' },
              ]}
            />
            <SelectField
              id="default-aspect"
              label="Aspect ratio"
              value={draft.settings.defaultAspect}
              onChange={(v) => setDraft({ ...draft, settings: { ...draft.settings, defaultAspect: v } })}
              options={[
                { value: '9:16', label: '9:16 — Shorts, Reels, TikTok' },
                { value: '1:1', label: '1:1 — Square' },
                { value: '16:9', label: '16:9 — Landscape' },
              ]}
            />
            <SelectField
              id="default-count"
              label="Number of clips"
              value={draft.settings.defaultClipCount}
              onChange={(v) => setDraft({ ...draft, settings: { ...draft.settings, defaultClipCount: v } })}
              options={[
                { value: 'auto', label: 'Auto (scales with length)' },
                { value: '3', label: '3 clips' },
                { value: '5', label: '5 clips' },
                { value: '10', label: '10 clips' },
              ]}
            />
            <SelectField
              id="default-duration"
              label="Clip duration"
              value={draft.settings.defaultDuration}
              onChange={(v) => setDraft({ ...draft, settings: { ...draft.settings, defaultDuration: v } })}
              options={[
                { value: '15-30', label: '15–30 seconds' },
                { value: '30-60', label: '30–60 seconds' },
                { value: '60-90', label: '60–90 seconds' },
              ]}
            />
          </div>

          <ToggleRow
            id="auto-brand"
            label="Apply my brand kit automatically"
            hint="New projects start with brand colours and watermark enabled."
            checked={draft.settings.autoApplyBrandKit}
            onChange={(v) => setDraft({ ...draft, settings: { ...draft.settings, autoApplyBrandKit: v } })}
          />
          <ToggleRow
            id="auto-zoom"
            label="Automatic zoom"
            hint="Clips punch in when the speaker gets loud. Off turns it off for every clip, including ones already made; the editor's own zoom still works."
            checked={draft.settings.autoZoom}
            onChange={(v) => setDraft({ ...draft, settings: { ...draft.settings, autoZoom: v } })}
          />
          <ToggleRow
            id="email-notify"
            label="Email me when a job finishes"
            hint="In-app notifications always appear in the bell menu."
            checked={draft.settings.emailNotifications}
            onChange={(v) => setDraft({ ...draft, settings: { ...draft.settings, emailNotifications: v } })}
          />
        </CardContent>
      </Card>

      <EngineCard />

      <CookiesCard />

      <McpCard />

      <SocialCard />

      <PushCard />

      <LearningCard />

      {/* Capabilities */}
      {caps && (
        <Card>
          <CardHeader className="pb-4">
            <CardTitle>Server capabilities</CardTitle>
            <CardDescription>
              What this deployment can actually do right now. Configure providers in{' '}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">.env</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <CapabilityRow
              icon={Cpu}
              label="Media processing"
              status={caps.capabilities.ffmpeg ? 'ok' : 'missing'}
              value={caps.capabilities.ffmpegVersion?.replace('ffmpeg version ', '').split(' ')[0] ?? 'Not installed'}
              detail={
                caps.capabilities.ffmpeg
                  ? caps.capabilities.videoEncoder && caps.capabilities.videoEncoder !== 'libx264'
                    ? `ffmpeg is available. Clips are encoded on the graphics card (${caps.capabilities.videoEncoder}).`
                    : 'ffmpeg is available. Clips are encoded on the CPU (libx264) — no working GPU encoder was found.'
                  : 'Install ffmpeg or set FFMPEG_PATH. Without it, videos cannot be processed.'
              }
            />
            <CapabilityRow
              icon={Link2}
              label="Link import (yt-dlp)"
              status={caps.capabilities.ytdlp.version ? 'ok' : 'missing'}
              value={caps.capabilities.ytdlp.version ?? 'Not found'}
              detail={
                caps.capabilities.ytdlp.version
                  ? `Found via ${caps.capabilities.ytdlp.via}: ${caps.capabilities.ytdlp.command}`
                  : `Looked in ${caps.capabilities.ytdlp.tried.join(', ')}. Installing it with pip or winget is picked up within seconds. If it lives somewhere else, set YTDLP_PATH in .env to its full path and restart ClipForge.`
              }
            />
            {caps.capabilities.ytdlp.version && (
              <CapabilityRow
                icon={Radio}
                label="Stream VODs"
                status={caps.capabilities.ytdlp.impersonate === false ? 'demo' : 'ok'}
                value={
                  caps.capabilities.ytdlp.impersonate === false
                    ? 'Twitch only'
                    : caps.capabilities.ytdlp.impersonate
                      ? 'Twitch and Kick'
                      : 'Twitch'
                }
                detail={
                  caps.capabilities.ytdlp.impersonate === false
                    ? 'Kick turns away clients that do not look like a browser. Install yt-dlp with its curl-cffi extra — pip install -U "yt-dlp[default,curl-cffi]" — or use the standalone yt-dlp.exe, which includes it.'
                    : 'Past broadcasts are read through yt-dlp: chat replay, a low-quality scan, then only the moments in full quality.'
                }
              />
            )}
            <CapabilityRow
              icon={Mic}
              label="Transcription"
              status={caps.capabilities.transcriptionConfigured ? 'ok' : 'demo'}
              value={caps.capabilities.transcriptionProvider}
              detail={
                caps.capabilities.transcriptionConfigured
                  ? 'Real speech-to-text is configured.'
                  : 'No key set — transcripts come from the audio silence map plus a demo script.'
              }
            />
            <CapabilityRow
              icon={Sparkles}
              label="Content analysis"
              status={caps.capabilities.aiConfigured ? 'ok' : 'demo'}
              value={caps.capabilities.aiProvider}
              detail={
                caps.capabilities.aiConfigured
                  ? (caps.capabilities.aiHealth ?? 'An LLM refines scoring and writes titles.')
                  : // Say why: "no key" is wrong when Ollama is named but not running or not pulled.
                    (caps.capabilities.reasons.find((r) => r.startsWith('Ollama')) ??
                      'No LLM key set — the built-in deterministic scorer is used. Clips are still real and content-specific.')
              }
            />
            <CapabilityRow
              icon={HardDrive}
              label="Storage"
              status="ok"
              value={caps.capabilities.storage}
              detail={
                caps.capabilities.storage === 'local'
                  ? 'Files are stored on this server’s disk.'
                  : 'Files are stored in your S3-compatible bucket.'
              }
            />
            <CapabilityRow icon={Database} label="Database" status="ok" value="PostgreSQL" detail="Connected." />
          </CardContent>
        </Card>
      )}

      {/* Danger zone. With SINGLE_USER there is no session to leave. */}
      {canSignOut && (
        <Card className="border-destructive/25">
          <CardHeader className="pb-4">
            <CardTitle>Session</CardTitle>
          </CardHeader>
          <CardContent>
            <Button variant="outline" loading={signOut.pending} onClick={() => void signOut.run()}>
              <LogOut className="size-4" />
              Sign out
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function SelectField({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function ToggleRow({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
      <div>
        <Label htmlFor={id} className="cursor-pointer">
          {label}
        </Label>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{hint}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function CapabilityRow({
  icon: Icon,
  label,
  status,
  value,
  detail,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  status: 'ok' | 'demo' | 'missing';
  value: string;
  detail: string;
}) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-border p-3">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{label}</span>
          <Badge variant={status === 'ok' ? 'success' : status === 'demo' ? 'warning' : 'destructive'}>
            {status === 'ok' ? 'Live' : status === 'demo' ? 'Demo' : 'Unavailable'}
          </Badge>
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">{value}</code>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{detail}</p>
      </div>
    </div>
  );
}
