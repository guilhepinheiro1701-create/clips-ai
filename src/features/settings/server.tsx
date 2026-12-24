'use client';

/** The phone's alerts, the YouTube cookies, and what this server can do. */
import { useEffect, useRef, useState } from 'react';
import { Database, FileText, HardDrive, Link2, Mic, Radio, Send, Sparkles, Trash2, Upload, Video } from 'lucide-react';
import { InlineError } from '@/components/common/error-state';
import { Gem, Labelled, Panel, Row, Status, type Tone } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/client/api';
import type { Capabilities } from '@/types';
import { useSetting } from './use-setting';

/** A topic name nobody will guess: anyone who knows a public ntfy topic can read it. */
function newTopic(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return `https://ntfy.sh/clipforge-${Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 16)}`;
}

interface Fcm { package: string; project: string | null; hasApp: boolean; hasKey: boolean; devices: Array<{ name: string; at: string }> }

/** Google's push for the Android app: two files from a free Firebase project. */
function FcmPanel() {
  const { data, problem, busy, run } = useSetting<Fcm>('/api/settings/fcm');
  const files = useRef<HTMLInputElement>(null);
  if (problem) return <InlineError message={problem} />;
  if (!data) return <Skeleton className="h-60 rounded-2xl" />;
  const ready = data.hasApp && data.hasKey;
  const missing = !data.hasApp ? 'Falta o google-services.json' : 'Falta a chave da conta de serviço';
  const step = 'text-[15px] leading-[21px]';
  return (
    <Panel title="App do ClipForge, pelo push do Google" className="space-y-4">
      <Status tone={ready ? (data.devices.length ? 'good' : 'warn') : data.project ? 'warn' : 'quiet'}>{!data.project ? 'Desligado' : !ready ? missing : data.devices.length ? `Ligado em ${data.devices.map((d) => d.name).join(', ')}` : 'Pronto. Abra o app no celular para ele se cadastrar'}</Status>
      <p className="text-[15px] leading-[21px] text-muted-foreground">Os avisos chegam na hora, com o app fechado, sem aviso fixo e fora de casa também. Vão criptografados: o Google entrega, mas não lê. Sem isto o app pergunta ao servidor de tempos em tempos.</p>
      {!ready && (
        <ol className="well list-decimal space-y-2.5 p-4 pl-9 text-foreground/85 marker:text-foreground/40">
          <li className={step}>Entre em <a className="text-tint underline-offset-4 hover:underline" href="https://console.firebase.google.com" target="_blank" rel="noreferrer">console.firebase.google.com</a> e crie um projeto. É grátis. O Google Analytics pode ficar desligado.</li>
          <li className={step}>Adicione um app Android com este nome de pacote: <code className="select-all break-all rounded bg-foreground/10 px-1.5 py-0.5 text-[13px]">{data.package}</code></li>
          <li className={step}>Baixe o <b className="font-medium">google-services.json</b> e pule o resto do assistente.</li>
          <li className={step}>Na engrenagem, abra Configurações do projeto, Contas de serviço, e toque em <b className="font-medium">Gerar nova chave privada</b>. Baixa outro arquivo .json.</li>
          <li className={step}>Envie os dois arquivos aqui. A chave é secreta: não mande para mais ninguém.</li>
        </ol>
      )}
      <div className="flex flex-wrap gap-2.5">
        <input ref={files} type="file" accept=".json,application/json" multiple hidden aria-label="Arquivos do Firebase" onChange={(e) => { const picked = [...(e.target.files ?? [])].slice(0, 2); e.target.value = ''; if (picked.length) void run(async () => api.put<Fcm>('/api/settings/fcm', { files: await Promise.all(picked.map((f) => f.text())) }), 'Salvo'); }} />
        {ready && <Button disabled={busy} onClick={() => void run(() => api.post('/api/settings/fcm', {}).then(() => undefined), 'Teste enviado')}><Send /> Mandar um teste</Button>}
        <Button variant={ready ? 'outline' : 'default'} disabled={busy} onClick={() => files.current?.click()}><Upload /> {ready ? 'Trocar os arquivos' : 'Enviar os arquivos'}</Button>
        {data.project && <Button variant="ghost" disabled={busy} onClick={() => void run(() => api.delete<Fcm>('/api/settings/fcm'), 'Push desligado')}><Trash2 /> Desligar</Button>}
      </div>
    </Panel>
  );
}

export function PushPane() {
  const { data, problem, busy, run } = useSetting<{ url: string | null }>('/api/settings/push');
  const [draft, setDraft] = useState('');
  useEffect(() => setDraft(data?.url ?? ''), [data]);
  if (problem) return <InlineError message={problem} />;
  if (!data) return <Skeleton className="h-60 rounded-2xl" />;
  const changed = draft.trim() !== (data.url ?? '');
  const save = (url: string | null, done: string) => run(() => api.put('/api/settings/push', { url }), done);
  return (
    <div className="space-y-6">
      <FcmPanel />
      <Panel title="Pelo ntfy, para iPhone ou outro aparelho" className="space-y-4">
        <Status tone={data.url ? 'good' : 'quiet'}>{data.url ? 'Ligado' : 'Desligado'}</Status>
        <p className="text-[15px] leading-[21px] text-muted-foreground">Avisa quando um clipe é postado ou falha, quando uma meta é batida, e manda o resumo do dia às 21:30. Instale o app grátis ntfy, toque em + e assine o endereço abaixo.</p>
        <Labelled label="Endereço do tópico" htmlFor="push-url" hint="Funciona como uma senha: quem souber o endereço lê os avisos.">
          <Input id="push-url" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="https://ntfy.sh/seu-topico" spellCheck={false} />
        </Labelled>
        <div className="flex flex-wrap gap-2.5">
          {changed || !data.url ? <Button disabled={busy || !changed || !draft.trim()} onClick={() => void save(draft.trim(), 'Salvo. Mande um teste para conferir.')}>Salvar</Button> : <Button variant="outline" disabled={busy} onClick={() => void run(() => api.post('/api/settings/push', {}).then(() => undefined), 'Teste enviado')}><Send /> Mandar um teste</Button>}
          {!draft && <Button variant="outline" onClick={() => setDraft(newTopic())}>Criar um endereço</Button>}
          {data.url && <Button variant="ghost" disabled={busy} onClick={() => void save(null, 'Avisos desligados')}><Trash2 /> Desligar</Button>}
        </div>
      </Panel>
    </div>
  );
}

interface CookiesData { enabled: boolean; present: boolean; updatedAt: string | null; domains: string[] }

export function CookiesPane() {
  const { data, problem, busy, run } = useSetting<CookiesData>('/api/settings/cookies');
  const file = useRef<HTMLInputElement>(null);
  if (problem) return <InlineError message={problem} />;
  if (!data) return <Skeleton className="h-60 rounded-2xl" />;
  if (!data.enabled) return <Panel><p className="text-[15px] text-muted-foreground">Este servidor não tem onde guardar cookies.</p></Panel>;
  const good = data.domains.includes('youtube.com');
  return (
    <Panel title="Cookies do YouTube" className="space-y-4">
      <Status tone={!data.present ? 'quiet' : good ? 'good' : 'bad'}>{!data.present ? 'Nenhum arquivo' : good ? `Em uso${data.updatedAt ? `, de ${new Date(data.updatedAt).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' })}` : ''}` : 'Este arquivo não tem cookies do YouTube'}</Status>
      <p className="text-[15px] leading-[21px] text-muted-foreground">Às vezes o YouTube pede para confirmar que você não é um robô. Entre no YouTube num navegador, exporte o cookies.txt (a extensão “Get cookies.txt LOCALLY” faz isso) e envie aqui. Use uma conta Google secundária.</p>
      <p className="text-[13px] leading-[18px] text-foreground/50">O arquivo fica neste servidor e só vai para os sites a que pertence.</p>
      <div className="flex flex-wrap gap-2.5">
        <input ref={file} type="file" accept=".txt,text/plain" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(async () => api.put<CookiesData>('/api/settings/cookies', { text: await f.text() }), 'Cookies salvos. Cole o link de novo.'); }} />
        <Button variant={data.present ? 'outline' : 'default'} disabled={busy} onClick={() => file.current?.click()}><Upload /> {data.present ? 'Trocar o arquivo' : 'Enviar cookies.txt'}</Button>
        {data.present && <Button variant="ghost" disabled={busy} onClick={() => void run(() => api.delete<CookiesData>('/api/settings/cookies'), 'Cookies removidos')}><Trash2 /> Remover</Button>}
      </div>
    </Panel>
  );
}

export function ServerPane() {
  const { data, problem } = useSetting<{ capabilities: Capabilities }>('/api/capabilities');
  if (problem) return <InlineError message={problem} />;
  if (!data) return <Skeleton className="h-96 rounded-2xl" />;
  const c = data.capabilities;
  const yt = c.ytdlp;
  const gpu = c.videoEncoder && c.videoEncoder !== 'libx264';
  const rows: Array<{ icon: typeof Video; name: string; tone: Tone; state: string; detail: string }> = [
    { icon: Video, name: 'Vídeo', tone: c.ffmpeg ? 'good' : 'bad', state: c.ffmpeg ? (gpu ? 'Na placa de vídeo' : 'No processador') : 'Falta o ffmpeg', detail: c.ffmpeg ? `ffmpeg ${c.ffmpegVersion?.replace('ffmpeg version ', '').split(' ')[0] ?? ''}, ${c.videoEncoder ?? 'libx264'}` : 'Instale o ffmpeg ou defina FFMPEG_PATH. Sem ele nenhum vídeo é processado.' },
    { icon: Link2, name: 'Links', tone: yt.version ? 'good' : 'bad', state: yt.version ? 'Funcionando' : 'Falta o yt-dlp', detail: yt.version ? `yt-dlp ${yt.version}` : 'Instale o yt-dlp ou defina YTDLP_PATH com o caminho completo.' },
    { icon: Radio, name: 'Lives', tone: !yt.version ? 'bad' : yt.impersonate === false ? 'warn' : 'good', state: !yt.version ? 'Precisa do yt-dlp' : yt.impersonate === false ? 'Só Twitch' : yt.impersonate ? 'Twitch e Kick' : 'Twitch', detail: yt.impersonate === false ? 'Para a Kick, instale o yt-dlp com o extra curl-cffi.' : 'Lê o chat e baixa só os momentos bons em alta qualidade.' },
    { icon: Mic, name: 'Transcrição', tone: c.transcriptionConfigured ? 'good' : 'warn', state: c.transcriptionConfigured ? 'Funcionando' : 'Demonstração', detail: c.transcriptionConfigured ? c.transcriptionProvider : 'Nenhum serviço de voz configurado: o texto é de exemplo.' },
    { icon: Sparkles, name: 'Escolha dos clipes', tone: c.aiConfigured ? 'good' : 'warn', state: c.aiConfigured ? 'Com IA' : 'Sem IA', detail: c.aiConfigured ? (c.aiHealth ?? c.aiProvider) : 'As notas vêm só dos sinais medidos no vídeo.' },
    { icon: HardDrive, name: 'Arquivos', tone: 'good', state: c.storage === 'local' ? 'Neste servidor' : 'No seu bucket S3', detail: c.storage },
    { icon: Database, name: 'Banco de dados', tone: 'good', state: 'Conectado', detail: 'PostgreSQL' },
  ];
  return (
    <Panel title="O que este servidor faz" className="p-2.5">
      {rows.map((r) => (
        <Row key={r.name} className="items-start sm:items-center" lead={<Gem icon={r.icon} size={42} />} title={r.name} detail={<span className="whitespace-normal">{r.detail}</span>} trail={<Status tone={r.tone} className="mt-1 shrink-0 sm:mt-0">{r.state}</Status>} />
      ))}
      <p className="flex items-center gap-2 px-3 pb-2 pt-3 text-[13px] text-foreground/50"><FileText className="size-3.5" /> Mude os serviços no arquivo .env do servidor.</p>
    </Panel>
  );
}
