'use client';

/**
 * Writing a post the way each network's own composer does: typing # or @
 * opens suggestions for that network (the owner's history, the network's
 * usual hashtags, the @ directory and a live lookup on YouTube/Instagram),
 * the text is checked against each network's limits, a preview shows the
 * post as the network will, and a caption can be carried to the other
 * networks with each creator's @ on that network.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AtSign, BadgeCheck, Hash, X } from 'lucide-react';
import { Input, Textarea } from '@/components/ui/input';
import { toast } from 'sonner';
import { api, describeError } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { compact } from '@/lib/words';

export type Platform = 'youtube' | 'tiktok' | 'instagram' | 'facebook';
type Kind = 'hashtag' | 'mention';

export interface HashtagSuggestion {
  tag: string;
  uses: number;
  source: 'history' | 'other' | 'popular';
  from?: Platform;
}
export interface MentionSuggestion {
  handle: string;
  name: string | null;
  avatarUrl: string | null;
  followers: number | null;
  verified: boolean;
  uses: number;
  source: 'directory' | 'history' | 'youtube' | 'instagram' | 'tiktok' | 'other';
  from?: Platform;
  elsewhere: Partial<Record<Platform, string>>;
}
export interface HandleRow {
  id: string;
  platform: Platform;
  handle: string;
  name: string;
  avatarUrl: string | null;
  followers: number | null;
  verified: boolean;
}

type Suggestion = { kind: 'hashtag'; s: HashtagSuggestion } | { kind: 'mention'; s: MentionSuggestion };

const NETWORK: Record<Platform, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' };

/** Suggestions for what is being typed, a little after the last key. */
function useSuggestions(platform: Platform, kind: Kind | null, q: string) {
  const [items, setItems] = useState<Suggestion[]>([]);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (!kind) {
      setNote(null);
      return setItems([]);
    }
    let stop = false;
    const t = setTimeout(
      () => {
        const url = `/api/social/suggest?platform=${platform}&kind=${kind}&q=${encodeURIComponent(q)}`;
        void api
          .get<{ hashtags?: HashtagSuggestion[]; mentions?: MentionSuggestion[]; note?: string | null }>(url)
          .then((r) => {
            if (stop) return;
            setNote(r.note ?? null);
            setItems(kind === 'hashtag' ? (r.hashtags ?? []).map((s) => ({ kind, s })) : (r.mentions ?? []).map((s) => ({ kind, s })));
          })
          .catch(() => {
            if (stop) return;
            setItems([]);
            setNote('Não deu para carregar as sugestões agora.');
          });
      },
      // Live channel lookups cost quota: wait for a pause in typing.
      kind === 'mention' ? 350 : 120,
    );
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [platform, kind, q]);
  return { items, note };
}

/** A creator picked from the network's own lookup joins the @ directory, so the other networks can find them. */
function remember(platform: Platform, s: MentionSuggestion) {
  if (s.source === 'history') return;
  void api
    .post('/api/social/handles', {
      platform,
      handle: s.handle,
      name: s.name ?? s.handle,
      avatarUrl: s.avatarUrl,
      followers: s.followers,
      verified: s.verified,
      used: true,
    })
    .catch(() => {});
}

function SuggestionList({
  platform,
  items,
  note,
  active,
  onPick,
  onHover,
}: {
  platform: Platform;
  items: Suggestion[];
  note?: string | null;
  active: number;
  onPick: (s: Suggestion) => void;
  onHover: (i: number) => void;
}) {
  if (!items.length && !note) return null;
  return (
    <ul role="listbox" className="glass-float absolute left-0 right-0 top-full z-30 mt-2 max-h-72 overflow-auto rounded-xl p-1.5 text-[15px]">
      {!items.length && <li className="px-3 py-2 text-[13px] text-muted-foreground">Nenhuma sugestão do {NETWORK[platform]} para isso.</li>}
      {items.map((it, i) => (
        <li
          key={it.kind === 'hashtag' ? `#${it.s.tag}` : `@${it.s.handle}`}
          role="option"
          aria-selected={i === active}
          className={cn('flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-3 py-1.5', i === active && 'bg-foreground/10')}
          onMouseEnter={() => onHover(i)}
          // mousedown, so the field keeps its focus and caret.
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(it);
          }}
        >
          {it.kind === 'hashtag' ? (
            <>
              <Hash className="size-4 shrink-0 text-muted-foreground" />
              <span className="flex-1 font-medium">#{it.s.tag}</span>
              <span className="text-[13px] text-muted-foreground">
                {it.s.source === 'history'
                  ? `você usou ${it.s.uses}x no ${NETWORK[platform]}`
                  : it.s.source === 'other'
                    ? `você usou ${it.s.uses}x no ${NETWORK[it.s.from ?? platform]}`
                    : `comum no ${NETWORK[platform]}`}
              </span>
            </>
          ) : (
            <>
              {it.s.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={it.s.avatarUrl} alt="" className="size-7 shrink-0 rounded-full" referrerPolicy="no-referrer" />
              ) : (
                <AtSign className="size-7 shrink-0 rounded-full bg-muted p-1.5 text-muted-foreground" />
              )}
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1 font-medium">
                  <span className="truncate">{it.s.name ?? it.s.handle}</span>
                  {it.s.verified && <BadgeCheck className="size-3.5 shrink-0 text-tint" aria-label="Confirmado na rede" />}
                </span>
                <span className="block truncate text-[13px] text-muted-foreground">
                  @{it.s.handle}
                  {it.s.followers != null && ` · ${compact(it.s.followers)} ${platform === 'youtube' ? 'inscritos' : 'seguidores'}`}
                  {it.s.source === 'history' && ` · você já marcou ${it.s.uses}x`}
                  {it.s.source === 'other' && ` · @ no ${NETWORK[it.s.from ?? platform]}, confira se é o mesmo no ${NETWORK[platform]}`}
                </span>
              </span>
            </>
          )}
        </li>
      ))}
      {note && <li className="px-3 py-2 text-[13px] text-muted-foreground">{note}</li>}
    </ul>
  );
}

/** The #word or @word right before the caret, if any. */
function tokenAt(text: string, caret: number): { kind: Kind; q: string; start: number } | null {
  const m = /(^|[\s(])([#@])([\p{L}\p{N}._]*)$/u.exec(text.slice(0, caret));
  if (!m) return null;
  return { kind: m[2] === '#' ? 'hashtag' : 'mention', q: m[3]!, start: m.index + m[1]!.length };
}

function useNavigation(count: number, pick: (i: number) => void, close: () => void) {
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [count]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (!count) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : count - 1)) % count);
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      pick(active);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return true;
    }
    return false;
  };
  return { active, setActive, onKeyDown };
}

/** Caption field: # and @ open the network's suggestions, like the apps do. */
export function ComposeTextarea({
  id,
  platform,
  value,
  onChange,
  rows = 4,
  maxLength,
}: {
  id: string;
  platform: Platform;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  maxLength?: number;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [token, setToken] = useState<ReturnType<typeof tokenAt>>(null);
  const { items, note } = useSuggestions(platform, token?.kind ?? null, token?.q ?? '');
  const update = () => {
    const el = ref.current;
    setToken(el && el.selectionStart === el.selectionEnd ? tokenAt(el.value, el.selectionStart) : null);
  };
  const pick = (i: number) => {
    const it = items[i];
    const el = ref.current;
    if (!it || !token || !el) return;
    const word = it.kind === 'hashtag' ? `#${it.s.tag}` : `@${it.s.handle}`;
    const caret = el.selectionStart;
    const next = `${value.slice(0, token.start)}${word} ${value.slice(caret)}`;
    onChange(next);
    if (it.kind === 'mention') remember(platform, it.s);
    setToken(null);
    const at = token.start + word.length + 1;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(at, at);
    });
  };
  const nav = useNavigation(items.length, pick, () => setToken(null));
  return (
    <div className="relative">
      <Textarea
        ref={ref}
        id={id}
        value={value}
        rows={rows}
        maxLength={maxLength}
        onChange={(e) => {
          onChange(e.target.value);
          requestAnimationFrame(update);
        }}
        onKeyDown={(e) => {
          if (token) nav.onKeyDown(e);
        }}
        onKeyUp={(e) => {
          if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) update();
        }}
        onClick={update}
        onBlur={() => setToken(null)}
        aria-autocomplete="list"
      />
      {token && <SuggestionList platform={platform} items={items} note={note} active={nav.active} onPick={(s) => pick(items.indexOf(s))} onHover={nav.setActive} />}
    </div>
  );
}

/** Hashtags as chips; typing shows the network's suggestions. */
export function HashtagInput({ id, platform, value, onChange }: { id: string; platform: Platform; value: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState(false);
  const q = draft.replace(/^#+/, '');
  const { items: all } = useSuggestions(platform, open ? 'hashtag' : null, q);
  const items = all.filter(
    (it) => it.kind === 'hashtag' && !value.some((v) => v.toLowerCase() === it.s.tag.toLowerCase()),
  );
  const add = (raw: string) => {
    const tag = raw.trim().replace(/^#+/, '').replace(/\s+/g, '');
    if (tag && !value.some((v) => v.toLowerCase() === tag.toLowerCase())) onChange([...value, tag]);
    setDraft('');
  };
  const nav = useNavigation(items.length, (i) => {
    const it = items[i];
    if (it?.kind === 'hashtag') add(it.s.tag);
  }, () => setOpen(false));
  return (
    <div className="relative">
      <div className="well flex min-h-12 flex-wrap items-center gap-1.5 px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring/70">
        {value.map((t) => (
          <span key={t} className="inline-flex items-center rounded-full bg-foreground/10 pl-3 text-[13px]">
            #{t}
            <button type="button" aria-label={`Tirar #${t}`} className="grid size-8 place-items-center rounded-full text-foreground/55 hover:text-foreground" onClick={() => onChange(value.filter((v) => v !== t))}>
              <X className="size-3.5" />
            </button>
          </span>
        ))}
        <Input
          id={id}
          value={draft}
          placeholder={value.length ? '' : 'Digite # para ver sugestões'}
          className="h-9 min-w-28 flex-1 bg-transparent px-2 hover:bg-transparent focus-visible:ring-0"
          onFocus={() => setOpen(true)}
          onBlur={() => {
            setOpen(false);
            if (draft.trim()) add(draft);
          }}
          onChange={(e) => {
            const v = e.target.value;
            // Space or comma ends a hashtag, as in the apps.
            if (/[\s,]$/.test(v)) return add(v);
            setDraft(v);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (nav.onKeyDown(e)) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              add(draft);
            } else if (e.key === 'Backspace' && !draft && value.length) {
              onChange(value.slice(0, -1));
            }
          }}
        />
      </div>
      {open && <SuggestionList platform={platform} items={items} active={nav.active} onPick={(s) => s.kind === 'hashtag' && add(s.s.tag)} onHover={nav.setActive} />}
    </div>
  );
}

// --- Each network's rules -------------------------------------------------------

const TAG_RE = /(?:^|[^\w&])#([\p{L}\p{N}_]+)/gu;
const MENTION_RE = /(?:^|[^\w.])@([A-Za-z0-9._]+)/g;

export interface Draft {
  title: string;
  caption: string;
  hashtags: string[];
}

/** The text the network will show, built the way the connectors build it. */
export function finalText(platform: Platform, d: Draft) {
  const line = d.hashtags.map((t) => `#${t}`).join(' ');
  const body = [(platform === 'youtube' ? d.caption : d.caption || d.title).trim(), line].filter(Boolean).join('\n\n');
  return { title: platform === 'youtube' ? d.title : '', body };
}

export interface Check {
  level: 'error' | 'warn';
  text: string;
}

export function checks(platform: Platform, d: Draft): Check[] {
  const { title, body } = finalText(platform, d);
  const tags = new Set([...body.matchAll(TAG_RE)].map((m) => m[1]!.toLowerCase()));
  const mentions = new Set([...body.matchAll(MENTION_RE)].map((m) => m[1]!.toLowerCase()));
  const out: Check[] = [];
  if (platform === 'youtube') {
    if (!title.trim()) out.push({ level: 'error', text: 'O YouTube precisa de um título.' });
    if (title.length > 100) out.push({ level: 'error', text: `Título com ${title.length} caracteres: o máximo é 100.` });
    if (/[<>]/.test(title + body)) out.push({ level: 'warn', text: 'O YouTube remove os sinais < e >.' });
    if (body.length > 5000) out.push({ level: 'error', text: `Descrição com ${body.length} caracteres: o máximo é 5.000.` });
    if (tags.size > 15) out.push({ level: 'error', text: `${tags.size} hashtags: com mais de 15 o YouTube ignora todas.` });
    if (!tags.has('shorts')) out.push({ level: 'warn', text: 'Sem #shorts: comum nos Shorts, mas opcional.' });
  } else {
    if (body.length > 2200) out.push({ level: 'error', text: `Legenda com ${body.length} caracteres: o máximo é 2.200.` });
    if (!body.trim()) out.push({ level: 'warn', text: 'Legenda vazia.' });
  }
  if (platform === 'instagram') {
    if (tags.size > 30) out.push({ level: 'error', text: `${tags.size} hashtags: o Instagram aceita no máximo 30.` });
    if (mentions.size > 20) out.push({ level: 'error', text: `${mentions.size} marcações: o Instagram aceita no máximo 20.` });
  }
  if (platform === 'tiktok' && tags.size > 10) out.push({ level: 'warn', text: `${tags.size} hashtags: no TikTok, 3 a 5 costumam render mais.` });
  return out;
}

export function limitOf(platform: Platform) {
  return platform === 'youtube' ? 5000 : 2200;
}

/** Text with #tags and @handles coloured like the apps show them. */
function Highlighted({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  const re = /([#@][\p{L}\p{N}._]+)/gu;
  let last = 0;
  for (const m of text.matchAll(re)) {
    parts.push(text.slice(last, m.index));
    parts.push(
      <span key={m.index} className="text-sky-400">
        {m[0]}
      </span>,
    );
    last = m.index! + m[0].length;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}

/** The post as the network shows it, under the video. */
export function PostPreview({ platform, draft, account }: { platform: Platform; draft: Draft; account: { name: string; handle: string | null; avatarUrl?: string | null } | null }) {
  const { title, body } = finalText(platform, draft);
  const who = account?.handle ? `@${account.handle.replace(/^@/, '')}` : (account?.name ?? 'sua conta');
  return (
    <div className="rounded-xl bg-black p-4 text-[15px] leading-[21px] text-white">
      <div className="mb-2 flex items-center gap-2">
        {account?.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={account.avatarUrl} alt="" className="size-7 rounded-full" referrerPolicy="no-referrer" />
        ) : (
          <span className="size-7 rounded-full bg-white/20" />
        )}
        <span className="font-semibold">{who}</span>
        <span className="ml-auto text-[13px] text-white/50">Prévia no {NETWORK[platform]}</span>
      </div>
      {platform === 'youtube' && <p className="mb-1 font-semibold">{title || 'Sem título'}</p>}
      <p className={cn('whitespace-pre-wrap break-words', platform === 'youtube' ? 'text-white/80' : '')}>
        <Highlighted text={body || ' '} />
      </p>
    </div>
  );
}

// --- Carrying a post to the other networks ---------------------------------------

/** Hashtags that only mean something on one network. */
const ONLY_ON: Record<Platform, RegExp> = {
  youtube: /^shorts/i,
  tiktok: /^(fyp|foryou|foryoupage|fy|paravoce|pravoce|tiktok)/i,
  instagram: /^(reels|instagram|insta)/i,
  facebook: /^(facebook|fb)/i,
};
const HOME_TAG: Record<Platform, string> = { youtube: 'shorts', tiktok: 'fyp', instagram: 'reels', facebook: 'reels' };

/**
 * The draft for another network: each @ becomes the same creator's @ there
 * (from the directory) and the source network's own hashtags give way to the
 * target's. Returns the @ that have no known handle on the target.
 */
export function carry(from: Platform, to: Platform, d: Draft, directory: HandleRow[]): { draft: Draft; unknown: string[] } {
  const unknown = new Set<string>();
  const swap = (text: string) =>
    text.replace(/(^|[^\w.])@([A-Za-z0-9._]+)/g, (all, pre: string, handle: string) => {
      const src = directory.find((r) => r.platform === from && r.handle.toLowerCase() === handle.toLowerCase());
      const dst = src && directory.find((r) => r.platform === to && r.name.toLowerCase() === src.name.toLowerCase());
      if (dst) return `${pre}@${dst.handle}`;
      unknown.add(handle);
      return all;
    });
  const kept = d.hashtags.filter((t) => !ONLY_ON[from].test(t) && !ONLY_ON[to].test(t));
  return {
    draft: { title: swap(d.title), caption: swap(d.caption), hashtags: [HOME_TAG[to], ...kept].slice(0, 30) },
    unknown: [...unknown],
  };
}

// --- The @ directory ------------------------------------------------------------

/** Each creator's @ on every network, editable: the same creator has a different @ on each. */
export function HandleDirectory({ rows, onChanged }: { rows: HandleRow[]; onChanged: () => void }) {
  const creators = useMemo(() => {
    const m = new Map<string, { name: string; by: Partial<Record<Platform, HandleRow>> }>();
    for (const r of rows) {
      const k = r.name.toLowerCase();
      const c = m.get(k) ?? { name: r.name, by: {} };
      c.by[r.platform] = r;
      m.set(k, c);
    }
    return [...m.values()];
  }, [rows]);
  const [newName, setNewName] = useState('');
  const save = async (platform: Platform, name: string, handle: string, old?: HandleRow) => {
    const h = handle.trim().replace(/^@+/, '');
    if (old && old.handle === h) return;
    try {
      // The new one first: a refused @ must not cost the old one.
      if (h) await api.post('/api/social/handles', { platform, handle: h, name });
      if (old) await api.delete(`/api/social/handles/${old.id}`);
    } catch (err) {
      toast.error(describeError(err).message);
    }
    onChanged();
  };
  const networks: Platform[] = ['youtube', 'tiktok', 'instagram', 'facebook'];
  return (
    <div className="space-y-3 text-[15px]">
      <p className="text-[13px] leading-[18px] text-muted-foreground">
        O @ de um canal muda de rede para rede. Ao copiar um texto para outra rede, cada @ vira o @ do mesmo canal lá.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead className="text-[13px] text-muted-foreground">
            <tr>
              <th className="py-1 pr-2 font-normal">Canal</th>
              {networks.map((p) => (
                <th key={p} className="py-1 pr-2 font-normal">
                  {NETWORK[p]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {creators.map((c) => (
              <tr key={c.name}>
                <td className="py-1 pr-2 font-medium">{c.name}</td>
                {networks.map((p) => (
                  <td key={p} className="py-1 pr-2">
                    <Input
                      key={c.by[p]?.handle ?? ''}
                      defaultValue={c.by[p] ? `@${c.by[p]!.handle}` : ''}
                      placeholder="@"
                      className="h-10 min-w-32"
                      onBlur={(e) => void save(p, c.name, e.target.value, c.by[p])}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex gap-2">
        <Input value={newName} placeholder="Novo canal (nome)" className="h-10 min-w-32" onChange={(e) => setNewName(e.target.value)} />
        <span className="self-center text-[13px] text-muted-foreground">depois preencha o @ em cada rede</span>
      </div>
      {newName.trim() && (
        <div className="flex gap-2">
          {networks.map((p) => (
            <Input
              key={p}
              placeholder={`@ no ${NETWORK[p]}`}
              className="h-10 min-w-32"
              onBlur={(e) => {
                if (!e.target.value.trim()) return;
                void save(p, newName.trim(), e.target.value).then(() => setNewName(''));
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
