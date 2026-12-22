'use client';

/**
 * Postar: pick a rendered clip, write its text per platform, post it now or
 * at a set time, and follow every post (status, public link, errors).
 *
 * The server refuses a second post of the same video on one platform (the
 * championship rule); this page also greys out the platforms a clip already
 * went to. Accounts and developer apps are set up in Settings > Social posting.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, RotateCcw, Send, X } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState } from '@/components/common/empty-state';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api, describeError } from '@/lib/client/api';
import { signedUrl } from '@/lib/client/media';
import type { ClipDto } from '@/services/clips';
import type { SocialAccountView, SocialOverview } from '@/features/settings/social-card';

type Platform = 'youtube' | 'tiktok' | 'instagram' | 'facebook';
const PLATFORMS: Platform[] = ['youtube', 'tiktok', 'instagram', 'facebook'];
const LABEL: Record<Platform, string> = { youtube: 'YouTube Shorts', tiktok: 'TikTok', instagram: 'Instagram Reels', facebook: 'Facebook Reels' };

interface PostView {
  id: string;
  clipId: string | null;
  clipTitle: string | null;
  platform: Platform;
  accountName: string | null;
  title: string;
  status: string;
  scheduledAt: string;
  publishedAt: string | null;
  url: string | null;
  error: string | null;
}

interface CreatorInfo {
  creator_nickname: string;
  creator_username: string;
  privacy_level_options: string[];
  max_video_post_duration_sec: number;
}

interface TargetState {
  on: boolean;
  accountId: string;
  privacy: string;
  custom: boolean;
  title: string;
  caption: string;
  categoryId: string;
}

const LIVE = ['scheduled', 'posting', 'processing', 'published'];
const RUNNING = ['scheduled', 'posting', 'processing'];

const YT_CATEGORIES = [
  ['20', 'Gaming'],
  ['24', 'Entertainment'],
  ['23', 'Comedy'],
  ['22', 'People & Blogs'],
  ['17', 'Sports'],
] as const;

const TT_PRIVACY_LABEL: Record<string, string> = {
  PUBLIC_TO_EVERYONE: 'Everyone',
  MUTUAL_FOLLOW_FRIENDS: 'Friends',
  FOLLOWER_OF_CREATOR: 'Followers',
  SELF_ONLY: 'Only me',
};

const selectClass = 'h-9 rounded-md border bg-background px-2 text-sm';

const parseTags = (s: string) =>
  s
    .split(/[\s,]+/)
    .map((t) => t.replace(/^#+/, ''))
    .filter(Boolean);

function statusBadge(status: string) {
  const variant = status === 'published' ? 'secondary' : status === 'failed' ? 'destructive' : 'outline';
  return <Badge variant={variant as 'secondary' | 'destructive' | 'outline'}>{status}</Badge>;
}

export function PostView() {
  const [clips, setClips] = useState<ClipDto[] | null>(null);
  const [social, setSocial] = useState<SocialOverview | null>(null);
  const [posts, setPosts] = useState<PostView[]>([]);
  const [clipId, setClipId] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const [tags, setTags] = useState('');
  const [when, setWhen] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [creator, setCreator] = useState<Record<string, CreatorInfo | string>>({});
  const [targets, setTargets] = useState<Record<Platform, TargetState>>(() =>
    Object.fromEntries(
      PLATFORMS.map((p) => [p, { on: false, accountId: '', privacy: p === 'youtube' ? 'public' : '', custom: false, title: '', caption: '', categoryId: '20' }]),
    ) as Record<Platform, TargetState>,
  );

  const loadPosts = useCallback(async () => {
    try {
      setPosts((await api.get<{ posts: PostView[] }>('/api/social/posts?limit=100')).posts);
    } catch {
      /* the list just stays as it was */
    }
  }, []);

  useEffect(() => {
    void api
      .get<{ items: ClipDto[] }>('/api/clips?status=RENDERED&sort=recent&pageSize=100')
      .then((r) => setClips(r.items.filter((c) => c.render?.status === 'COMPLETED' && c.render.outputKey)))
      .catch(() => setClips([]));
    void api.get<SocialOverview>('/api/social').then(setSocial).catch(() => setSocial({ platforms: [], accounts: [] }));
    void loadPosts();
    const q = new URLSearchParams(window.location.search);
    if (q.get('connected')) toast.success(`${q.get('connected')} connected`);
    if (q.get('connectError')) toast.error(q.get('connectError'));
    const c = q.get('clip');
    if (c) setClipId(c);
  }, [loadPosts]);

  // Follow running posts.
  useEffect(() => {
    if (!posts.some((p) => RUNNING.includes(p.status))) return;
    const t = setInterval(() => void loadPosts(), 5000);
    return () => clearInterval(t);
  }, [posts, loadPosts]);

  const accounts = useMemo(() => {
    const by: Record<Platform, SocialAccountView[]> = { youtube: [], tiktok: [], instagram: [], facebook: [] };
    for (const a of social?.accounts ?? []) by[a.platform]?.push(a);
    return by;
  }, [social]);

  // Default account per platform once accounts load.
  useEffect(() => {
    setTargets((t) => {
      const next = { ...t };
      for (const p of PLATFORMS) if (!next[p].accountId && accounts[p][0]) next[p] = { ...next[p], accountId: accounts[p][0].id };
      return next;
    });
  }, [accounts]);

  const clip = clips?.find((c) => c.id === clipId) ?? null;

  // Prefill the text from the clip, and load its preview.
  useEffect(() => {
    if (!clip) return;
    setTitle(clip.title);
    setCaption(clip.description || clip.hook || '');
    setTags(clip.hashtags.map((t) => `#${t.replace(/^#+/, '')}`).join(' '));
    setPreview(null);
    if (clip.render?.outputKey) void signedUrl(clip.render.outputKey, 'render', clip.render.id).then(setPreview).catch(() => setPreview(null));
  }, [clip]);

  const postedOn = useMemo(() => {
    const set = new Map<Platform, PostView>();
    for (const p of posts) if (p.clipId === clipId && LIVE.includes(p.status)) set.set(p.platform, p);
    return set;
  }, [posts, clipId]);

  // TikTok wants creator_info read before every post: privacy options and limits.
  const tiktokAccount = targets.tiktok.accountId;
  useEffect(() => {
    if (!targets.tiktok.on || !tiktokAccount || creator[tiktokAccount]) return;
    void api
      .get<{ creator: CreatorInfo }>(`/api/social/accounts/${tiktokAccount}/creator-info`)
      .then((r) => setCreator((c) => ({ ...c, [tiktokAccount]: r.creator })))
      .catch((err) => setCreator((c) => ({ ...c, [tiktokAccount]: describeError(err).message })));
  }, [targets.tiktok.on, tiktokAccount, creator]);

  const set = (p: Platform, change: Partial<TargetState>) => setTargets((t) => ({ ...t, [p]: { ...t[p], ...change } }));

  const submit = async () => {
    if (!clip) return;
    const chosen = PLATFORMS.filter((p) => targets[p].on && targets[p].accountId);
    if (!chosen.length) return toast.error('Pick at least one platform.');
    const hashtags = parseTags(tags);
    setSubmitting(true);
    try {
      await api.post('/api/social/posts', {
        clipId: clip.id,
        scheduleAt: when ? new Date(when).toISOString() : null,
        targets: chosen.map((p) => {
          const t = targets[p];
          return {
            accountId: t.accountId,
            title: t.custom && t.title ? t.title : title,
            caption: t.custom && t.caption ? t.caption : caption,
            hashtags,
            privacy: p === 'instagram' || p === 'facebook' ? null : t.privacy || null,
            options: p === 'youtube' ? { categoryId: t.categoryId } : {},
          };
        }),
      });
      toast.success(when ? 'Scheduled' : 'Posting started');
      setTargets((t) => Object.fromEntries(PLATFORMS.map((p) => [p, { ...t[p], on: false }])) as Record<Platform, TargetState>);
      void loadPosts();
    } catch (err) {
      toast.error(describeError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  const change = async (id: string, action: 'cancel' | 'retry') => {
    try {
      await api.patch(`/api/social/posts/${id}`, { action });
      void loadPosts();
    } catch (err) {
      toast.error(describeError(err).message);
    }
  };

  const noAccounts = social && social.accounts.length === 0;

  return (
    <div className="space-y-6">
      <PageHeader title="Postar" description="Post rendered clips to YouTube Shorts, TikTok and Instagram Reels, now or scheduled." />

      {noAccounts && (
        <EmptyState
          icon={Send}
          title="No account connected"
          description="Set up the developer apps and connect your accounts in Settings > Social posting."
          action={
            <Button asChild variant="outline">
              <Link href="/settings#social">Open Settings</Link>
            </Button>
          }
        />
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Card>
          <CardHeader className="pb-4">
            <CardTitle>Clip</CardTitle>
            <CardDescription>Only rendered clips can be posted.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <select className={`${selectClass} w-full`} value={clipId} onChange={(e) => setClipId(e.target.value)} aria-label="Clip">
              <option value="">{clips === null ? 'Loading…' : clips.length ? 'Choose a rendered clip' : 'No rendered clip yet'}</option>
              {clips?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.favorite ? '★ ' : ''}
                  {c.title} — {c.projectName} ({Math.round(c.render?.durationSec || c.durationSec)} s)
                </option>
              ))}
            </select>
            {clip && preview && (
              <video src={preview} controls playsInline className="mx-auto max-h-[420px] rounded-md bg-black" aria-label="Rendered clip" />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-4">
            <CardTitle>Text and platforms</CardTitle>
            <CardDescription>The same text goes everywhere unless you customise a platform.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="post-title">Title (YouTube, max 100)</Label>
              <Input id="post-title" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="post-caption">Caption / description</Label>
              <Textarea id="post-caption" value={caption} rows={3} maxLength={2000} onChange={(e) => setCaption(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="post-tags">Hashtags</Label>
              <Input id="post-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="#shorts #gaming" />
            </div>

            {PLATFORMS.map((p) => {
              const t = targets[p];
              const already = postedOn.get(p);
              const list = accounts[p];
              const info = p === 'tiktok' && t.accountId ? creator[t.accountId] : undefined;
              return (
                <div key={p} className="space-y-2 rounded-lg border p-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-sm font-medium">
                      <input
                        type="checkbox"
                        checked={t.on}
                        disabled={!list.length || Boolean(already) || !clip}
                        onChange={(e) => set(p, { on: e.target.checked })}
                      />
                      {LABEL[p]}
                    </label>
                    {already && (
                      <span className="text-xs text-muted-foreground">
                        Already {already.status}
                        {already.url && (
                          <a href={already.url} target="_blank" rel="noreferrer" className="ml-1 underline">
                            open
                          </a>
                        )}
                      </span>
                    )}
                    {!list.length && <span className="text-xs text-muted-foreground">No account connected</span>}
                    {list.length > 1 && (
                      <select className={selectClass} value={t.accountId} onChange={(e) => set(p, { accountId: e.target.value })} aria-label={`${LABEL[p]} account`}>
                        {list.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.handle ? `@${a.handle}` : a.name}
                          </option>
                        ))}
                      </select>
                    )}
                    {list.length === 1 && <span className="text-xs text-muted-foreground">{list[0].handle ? `@${list[0].handle}` : list[0].name}</span>}
                  </div>

                  {t.on && (
                    <div className="space-y-2 pl-6">
                      <div className="flex flex-wrap gap-2">
                        {p === 'youtube' && (
                          <>
                            <select className={selectClass} value={t.privacy} onChange={(e) => set(p, { privacy: e.target.value })} aria-label="YouTube visibility">
                              <option value="public">Public</option>
                              <option value="unlisted">Unlisted</option>
                              <option value="private">Private</option>
                            </select>
                            <select className={selectClass} value={t.categoryId} onChange={(e) => set(p, { categoryId: e.target.value })} aria-label="YouTube category">
                              {YT_CATEGORIES.map(([id, name]) => (
                                <option key={id} value={id}>
                                  {name}
                                </option>
                              ))}
                            </select>
                          </>
                        )}
                        {p === 'tiktok' &&
                          (typeof info === 'string' ? (
                            <span className="text-xs text-destructive">{info}</span>
                          ) : info ? (
                            <>
                              <span className="self-center text-xs text-muted-foreground">Posting as {info.creator_nickname} (@{info.creator_username})</span>
                              <select className={selectClass} value={t.privacy} onChange={(e) => set(p, { privacy: e.target.value })} aria-label="Who can see the TikTok post">
                                <option value="">Who can see this?</option>
                                {info.privacy_level_options.map((o) => (
                                  <option key={o} value={o}>
                                    {TT_PRIVACY_LABEL[o] ?? o}
                                  </option>
                                ))}
                              </select>
                            </>
                          ) : (
                            <span className="text-xs text-muted-foreground">Reading the account’s options…</span>
                          ))}
                        <label className="flex items-center gap-1 text-xs">
                          <input type="checkbox" checked={t.custom} onChange={(e) => set(p, { custom: e.target.checked })} />
                          Customise text
                        </label>
                      </div>
                      {t.custom && (
                        <div className="space-y-2">
                          {p === 'youtube' && <Input value={t.title} maxLength={100} placeholder={title} onChange={(e) => set(p, { title: e.target.value })} aria-label="YouTube title" />}
                          <Textarea value={t.caption} rows={2} maxLength={2000} placeholder={caption} onChange={(e) => set(p, { caption: e.target.value })} aria-label={`${LABEL[p]} caption`} />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <Label htmlFor="post-when">Schedule (empty = now)</Label>
                <Input id="post-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
              </div>
              <Button onClick={() => void submit()} disabled={submitting || !clip || !PLATFORMS.some((p) => targets[p].on)}>
                <Send className="size-4" />
                {when ? 'Schedule' : 'Post now'}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-4">
          <CardTitle>History</CardTitle>
          <CardDescription>Every post, newest first. A video goes once per platform.</CardDescription>
        </CardHeader>
        <CardContent>
          {posts.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing posted yet.</p>
          ) : (
            <ul className="divide-y">
              {posts.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                  {statusBadge(p.status)}
                  <span className="font-medium">{LABEL[p.platform] ?? p.platform}</span>
                  <span className="text-muted-foreground">{p.accountName}</span>
                  <span className="min-w-0 flex-1 truncate">{p.clipTitle ?? p.title}</span>
                  <span className="text-xs text-muted-foreground">
                    {new Date(p.publishedAt ?? p.scheduledAt).toLocaleString()}
                  </span>
                  {p.url && (
                    <a href={p.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs underline">
                      Open <ExternalLink className="size-3" />
                    </a>
                  )}
                  {p.status === 'scheduled' && (
                    <Button size="sm" variant="ghost" onClick={() => void change(p.id, 'cancel')}>
                      <X className="size-4" /> Cancel
                    </Button>
                  )}
                  {(p.status === 'failed' || p.status === 'cancelled') && (
                    <Button size="sm" variant="ghost" onClick={() => void change(p.id, 'retry')}>
                      <RotateCcw className="size-4" /> Retry
                    </Button>
                  )}
                  {p.error && <p className="w-full text-xs text-destructive">{p.error}</p>}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
