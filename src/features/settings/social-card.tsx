'use client';

/**
 * Settings > Social posting: the developer app for each platform (client id,
 * secret, redirect URI) and the accounts connected through it.
 *
 * Connecting never needs ClipForge to be reachable from the internet: the
 * platform sends the browser back to a loopback address that does not load,
 * and the owner pastes that address here. The secret and the tokens stay on
 * the server; this card only learns whether a secret is saved.
 */
import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Link2, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api, describeError } from '@/lib/client/api';

export interface SocialAccountView {
  id: string;
  platform: 'youtube' | 'tiktok' | 'instagram' | 'facebook';
  name: string;
  handle: string | null;
  avatarUrl?: string | null;
  lastError: string | null;
  expiresAt: string | null;
}

export interface SocialPlatformView {
  id: 'youtube' | 'tiktok' | 'instagram' | 'facebook';
  label: string;
  scopes: string[];
  notes: string[];
  config: { clientId: string; hasSecret: boolean; redirectUri: string; defaultRedirectUri: string; ready: boolean; sharedApp?: 'instagram' | null };
}

export interface SocialOverview {
  platforms: SocialPlatformView[];
  accounts: SocialAccountView[];
}

const CONSOLE: Record<SocialPlatformView['id'], { href: string; name: string }> = {
  youtube: { href: 'https://console.cloud.google.com/apis/credentials', name: 'Google Cloud console' },
  tiktok: { href: 'https://developers.tiktok.com/apps', name: 'TikTok for Developers' },
  instagram: { href: 'https://developers.facebook.com/apps', name: 'Meta for Developers' },
  facebook: { href: 'https://developers.facebook.com/apps', name: 'Meta for Developers' },
};

function PlatformSection({ platform, accounts, onChange }: { platform: SocialPlatformView; accounts: SocialAccountView[]; onChange: () => void }) {
  const [clientId, setClientId] = useState(platform.config.clientId);
  const [secret, setSecret] = useState('');
  const [redirect, setRedirect] = useState(platform.config.redirectUri);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<{ redirectUri: string } | null>(null);
  const [pasted, setPasted] = useState('');
  const [finishing, setFinishing] = useState(false);

  useEffect(() => {
    setClientId(platform.config.clientId);
    setRedirect(platform.config.redirectUri);
  }, [platform.config.clientId, platform.config.redirectUri]);

  const save = async () => {
    setSaving(true);
    try {
      await api.patch('/api/social/config', {
        platform: platform.id,
        clientId,
        ...(secret ? { clientSecret: secret } : {}),
        redirectUri: redirect === platform.config.defaultRedirectUri ? '' : redirect,
      });
      setSecret('');
      toast.success(`${platform.label}: app saved`);
      onChange();
    } catch (err) {
      toast.error(describeError(err).message);
    } finally {
      setSaving(false);
    }
  };

  const connect = async () => {
    try {
      const r = await api.post<{ authorizeUrl: string; redirectUri: string }>('/api/social/oauth/start', { platform: platform.id });
      setPending({ redirectUri: r.redirectUri });
      setPasted('');
      window.open(r.authorizeUrl, '_blank', 'noopener');
    } catch (err) {
      toast.error(describeError(err).message);
    }
  };

  const finish = async () => {
    setFinishing(true);
    try {
      const r = await api.post<{ account: SocialAccountView }>('/api/social/oauth/finish', { url: pasted });
      toast.success(`Connected ${r.account.handle ? `@${r.account.handle}` : r.account.name}`);
      setPending(null);
      onChange();
    } catch (err) {
      toast.error(describeError(err).message);
    } finally {
      setFinishing(false);
    }
  };

  const disconnect = async (a: SocialAccountView) => {
    if (!window.confirm(`Disconnect ${a.handle ? `@${a.handle}` : a.name}? Its login is deleted; past posts stay in the history.`)) return;
    try {
      await api.delete(`/api/social/accounts/${a.id}`);
      onChange();
    } catch (err) {
      toast.error(describeError(err).message);
    }
  };

  const console_ = CONSOLE[platform.id];
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">{platform.label}</h3>
        <div className="flex items-center gap-2">
          {platform.config.ready ? <Badge variant="secondary">App set up</Badge> : <Badge variant="outline">No app yet</Badge>}
          <a href={console_.href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline">
            {console_.name} <ExternalLink className="size-3" />
          </a>
        </div>
      </div>
      <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
        {platform.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      {platform.config.sharedApp === 'instagram' && (
        <p className="text-xs text-muted-foreground">
          Using the Instagram Meta app below. Add the Facebook Login for Business permissions to it, register the same redirect URI, then Connect. Save
          other values here only to use a different Meta app for Facebook.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${platform.id}-id`}>{platform.id === 'tiktok' ? 'Client key' : platform.id === 'instagram' || platform.id === 'facebook' ? 'App ID' : 'Client ID'}</Label>
          <Input id={`${platform.id}-id`} value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${platform.id}-secret`}>{platform.id === 'instagram' || platform.id === 'facebook' ? 'App secret' : 'Client secret'}</Label>
          <Input
            id={`${platform.id}-secret`}
            type="password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder={platform.config.hasSecret ? 'Saved (type to replace)' : ''}
            autoComplete="new-password"
          />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor={`${platform.id}-redirect`}>Redirect URI (register exactly this in the developer app)</Label>
          <Input id={`${platform.id}-redirect`} value={redirect} onChange={(e) => setRedirect(e.target.value)} autoComplete="off" />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => void save()} disabled={saving || !clientId}>
          Save app
        </Button>
        <Button size="sm" onClick={() => void connect()} disabled={!platform.config.ready}>
          <Link2 className="size-4" />
          Connect account
        </Button>
      </div>
      {pending && (
        <div className="space-y-2 rounded-md bg-muted p-3 text-sm">
          <p>
            Approve access in the tab that opened. The browser then goes to <code className="break-all">{pending.redirectUri}</code>,
            which will not load: that is expected. Copy the whole address from the browser bar and paste it here.
          </p>
          <div className="flex gap-2">
            <Input value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={`${pending.redirectUri}?code=...&state=...`} autoComplete="off" />
            <Button size="sm" onClick={() => void finish()} disabled={finishing || !pasted.trim()}>
              Finish
            </Button>
          </div>
        </div>
      )}
      {accounts.length > 0 && (
        <ul className="space-y-1">
          {accounts.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-2 text-sm">
              <span>
                {a.handle ? `@${a.handle}` : a.name}
                {a.lastError && <span className="ml-2 text-xs text-destructive">{a.lastError}</span>}
              </span>
              <Button size="sm" variant="ghost" onClick={() => void disconnect(a)} aria-label="Disconnect">
                <Trash2 className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function SocialCard() {
  const [data, setData] = useState<SocialOverview | null>(null);
  const load = useCallback(async () => {
    try {
      setData(await api.get<SocialOverview>('/api/social'));
    } catch {
      setData(null);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (!data) return null;
  return (
    <Card id="social">
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2">
          <Send className="size-4" />
          Social posting
        </CardTitle>
        <CardDescription>
          Post rendered clips to YouTube Shorts, TikTok and Instagram Reels with your own developer apps (official APIs, no
          third-party service). Secrets and logins stay on this server, encrypted. The setup guide is in
          docs/SOCIAL_POSTING.md.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {data.platforms.map((p) => (
          <PlatformSection key={p.id} platform={p} accounts={data.accounts.filter((a) => a.platform === p.id)} onChange={() => void load()} />
        ))}
      </CardContent>
    </Card>
  );
}
