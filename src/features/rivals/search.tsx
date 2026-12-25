'use client';

/** Pesquisar: how wanted a subject is on YouTube, and how good a title is. */
import { useState } from 'react';
import { Check, Search, UserPlus, X } from 'lucide-react';
import { Chip, Figure, Panel, Poster, Ring, Row, Status } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Avatar } from '@/features/viewx/parts';
import { api, describeError } from '@/lib/client/api';
import type { Research, TitleCheck } from '@/lib/rivals/types';
import { compact, count } from '@/lib/words';
import { Traits, ago, maybe } from './parts';

export function Finder({ onFollowed }: { onFollowed: () => void }) {
  const [words, setWords] = useState('');
  const [shorts, setShorts] = useState(true);
  const [r, setR] = useState<Research | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (q: string, short = shorts) => {
    if (q.trim().length < 2) return;
    setWords(q);
    setBusy(true);
    setProblem(null);
    try { setR(await api.get<Research>(`/api/rivals/research?q=${encodeURIComponent(q)}${short ? '&shorts=1' : ''}`)); } catch (err) { setProblem(describeError(err).message); }
    setBusy(false);
  };
  const follow = async (channelId: string) => {
    setAdding(channelId);
    try {
      await api.post('/api/rivals', { profile: `https://www.youtube.com/channel/${channelId}` });
      setR((x) => x && { ...x, channels: x.channels.map((c) => (c.channelId === channelId ? { ...c, followed: true } : c)) });
      onFollowed();
    } catch (err) { setProblem(describeError(err).message); }
    setAdding(null);
  };
  return (
    <div className="space-y-7">
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Panel title="Pesquisar um assunto" className="space-y-4">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void run(words); }}>
            <Input value={words} onChange={(e) => setWords(e.target.value)} placeholder="Ex.: padre exorcista" aria-label="Assunto" />
            <Button type="submit" size="icon" className="shrink-0" aria-label="Pesquisar" loading={busy}>{!busy && <Search />}</Button>
          </form>
          <div className="flex gap-2"><Chip on={shorts} onClick={() => { setShorts(true); if (r) void run(words, true); }}>Vídeos curtos</Chip><Chip on={!shorts} onClick={() => { setShorts(false); if (r) void run(words, false); }}>Todos</Chip></div>
          <p className="text-[13px] leading-[18px] text-foreground/50">Vídeos do YouTube no Brasil, dos últimos 90 dias. As notas são estimativas do ClipForge: o Google não publica o volume de buscas.</p>
          {problem && <Status tone="warn">{problem}</Status>}
        </Panel>
        <Titles />
      </div>
      {busy && !r && <Skeleton className="h-72 rounded-2xl" />}
      {r && (
        <div className={busy ? 'space-y-7 opacity-60' : 'space-y-7'}>
          <Panel title={`“${r.query}”`} className="space-y-5">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Figure value={r.opportunity} label="Oportunidade" hint="0 a 100, maior é melhor" />
              <Figure value={r.demand} label="Procura" hint={r.medianViewsPerDay === null ? undefined : `${compact(r.medianViewsPerDay)} views por dia no vídeo do meio`} />
              <Figure value={r.competition} label="Concorrência" hint="0 a 100, menor é melhor" />
              <Figure value={r.smallChannels} label="Canais pequenos" hint={`de ${count(r.videos.length, 'vídeo')} achados`} />
            </div>
            {r.suggestions.length > 0 && <div className="space-y-2"><p className="text-[13px] text-muted-foreground">As pessoas também procuram</p><div className="flex flex-wrap gap-2">{r.suggestions.map((s) => <Chip key={s} onClick={() => void run(s)}>{s}</Chip>)}</div></div>}
          </Panel>
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,8fr)_minmax(300px,5fr)]">
            <Panel title="Vídeos que mais rendem" className="p-2">
              {r.videos.slice(0, 20).map((v) => (
                <a key={v.videoId} href={v.url} target="_blank" rel="noreferrer" className="press flex items-center gap-3.5 rounded-xl px-2.5 py-2 hover:bg-foreground/[0.06]">
                  <Poster src={v.thumbnailUrl} className="h-[74px] w-[54px]" />
                  <span className="min-w-0 flex-1"><span className="line-clamp-2 text-[15px] font-medium leading-5">{v.title}</span><span className="mt-0.5 block truncate text-[13px] leading-[18px] text-muted-foreground">{v.channel} · {ago(v.publishedAt)}</span></span>
                  <span className="shrink-0 text-right"><span className="block text-[15px] font-medium tabular-nums">{compact(v.viewsPerDay)}</span><span className="block text-[12px] text-foreground/50">views por dia</span></span>
                </a>
              ))}
              {!r.videos.length && <p className="px-3 py-6 text-[15px] text-muted-foreground">Nenhum vídeo achado. Tente palavras mais simples.</p>}
            </Panel>
            <div className="space-y-6">
              <Panel title="Canais no assunto" className="p-2">
                {r.channels.map((c) => (
                  <Row
                    key={c.channelId} lead={<Avatar url={null} name={c.name} />} title={c.name} detail={`${maybe(c.subscribers)} inscritos · ${count(c.videos, 'vídeo')}`}
                    trail={c.followed ? <Status tone="good">Seguindo</Status> : <Button size="sm" variant="ghost" loading={adding === c.channelId} onClick={() => void follow(c.channelId)}>{adding !== c.channelId && <UserPlus />} Seguir</Button>}
                  />
                ))}
              </Panel>
              <Traits title="Palavras que puxam" list={r.words.slice(0, 10)} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Titles() {
  const [text, setText] = useState('');
  const [list, setList] = useState<TitleCheck[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async () => {
    const titles = text.split('\n').map((t) => t.trim()).filter(Boolean).slice(0, 20);
    if (!titles.length) return;
    setBusy(true);
    setProblem(null);
    try { setList((await api.post<{ titles: TitleCheck[] }>('/api/rivals/titles', { titles })).titles); } catch (err) { setProblem(describeError(err).message); }
    setBusy(false);
  };
  return (
    <Panel title="Dar nota aos títulos" className="space-y-4">
      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder="Um título por linha" aria-label="Títulos, um por linha" />
      <Button onClick={() => void run()} loading={busy} disabled={!text.trim()}>Comparar</Button>
      {problem && <Status tone="warn">{problem}</Status>}
      {list.map((t) => (
        <div key={t.title} className="flex gap-4 border-t border-foreground/[0.07] pt-4">
          <Ring value={t.score / 100} size={52}>{t.score}</Ring>
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="text-[15px] font-medium leading-5">{t.title}</p>
            {t.checks.map((c) => <p key={c.text} className="flex items-start gap-2 text-[13px] leading-[18px] text-muted-foreground">{c.ok ? <Check className="mt-0.5 size-3.5 shrink-0 text-success" /> : <X className="mt-0.5 size-3.5 shrink-0 text-warning" />}{c.text}</p>)}
          </div>
        </div>
      ))}
    </Panel>
  );
}
