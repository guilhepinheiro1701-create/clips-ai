'use client';

/** Connecting the Viewx account, how often it is read, and the costs the profit counts. */
import { useState } from 'react';
import { LogOut, RotateCcw, Send, Trophy } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { Labelled, Segments, Status } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { api, describeError } from '@/lib/client/api';
import type { ViewxReport } from '@/viewx/service';

export type ViewxStatus = ViewxReport['status'];
const EVERY = [1, 3, 6, 12, 24];

export function ViewxAccount({ status, onStatus }: { status: ViewxStatus; onStatus: (s?: ViewxStatus) => void }) {
  const [way, setWay] = useState<'email' | 'cookie'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [cookie, setCookie] = useState('');
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);

  const run = async (work: () => Promise<ViewxStatus | void>, done: string) => {
    setBusy(true);
    try {
      onStatus((await work()) ?? undefined);
      toast.success(done);
    } catch (err) {
      toast.error(describeError(err).message);
    } finally {
      setBusy(false);
    }
  };
  const mail = () => run(async () => { await api.post('/api/settings/viewx', { email: email.trim() }); setSent(true); setCode(''); }, 'Código enviado. Veja seu e-mail.');
  const connect = () => run(async () => { const s = await api.put<ViewxStatus>('/api/settings/viewx', way === 'cookie' ? { cookie } : { email: email.trim(), code: code.trim() }); setCookie(''); setCode(''); setSent(false); return s; }, 'Viewx conectada. Lendo sua conta.');

  return (
    <div className="space-y-5">
      {status.connected && (
        <>
          <div className="well space-y-1 p-[18px]">
            <Status tone={status.authExpired ? 'bad' : 'good'} className="text-[15px]">{status.authExpired ? 'Sessão expirada' : `Conectada${status.username ? ` como @${status.username}` : ''}`}</Status>
            <p className="text-[13px] leading-[18px] text-muted-foreground">Cada leitura mantém a sessão viva. Se expirar, entre com um novo código.</p>
          </div>
          <Labelled label="Ler a Viewx a cada"><Segments small label="Intervalo" value={String(status.intervalHours)} onChange={(h) => void run(() => api.patch<ViewxStatus>('/api/settings/viewx', { intervalHours: Number(h) }), `Lendo a cada ${h} h`)} options={EVERY.map((h) => ({ value: String(h), label: `${h} h` }))} /></Labelled>
        </>
      )}
      {(!status.connected || status.authExpired) && (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void (way === 'email' && !sent ? mail() : connect()); }}>
          <Segments small label="Como entrar" value={way} onChange={setWay} options={[{ value: 'email', label: 'E-mail' }, { value: 'cookie', label: 'Cookie do navegador' }]} />
          {way === 'cookie' ? (
            <Labelled label="Cookie" htmlFor="vx-cookie" hint="Num computador logado na viewx.com.br, copie o cabeçalho Cookie de uma requisição na aba Rede do navegador."><Textarea id="vx-cookie" value={cookie} rows={3} autoComplete="off" onChange={(e) => setCookie(e.target.value)} placeholder="__Secure-viral.session_token=…" /></Labelled>
          ) : (
            <>
              <Labelled label="E-mail da Viewx" htmlFor="vx-email"><Input id="vx-email" type="email" value={email} onChange={(e) => { setEmail(e.target.value); setSent(false); }} /></Labelled>
              {sent && <Labelled label="Código do e-mail" htmlFor="vx-code" hint={`A Viewx mandou um código para ${email}.`}><Input id="vx-code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.trim())} autoFocus /></Labelled>}
            </>
          )}
          {way === 'email' && !sent ? <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!email.trim()}><Send /> Me mande um código</Button>
            : <Button type="submit" size="lg" className="w-full" loading={busy} disabled={way === 'cookie' ? cookie.trim().length < 10 : code.length < 4}><Trophy /> Conectar a Viewx</Button>}
          {way === 'email' && sent && <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={() => void mail()}><RotateCcw /> Mandar outro código</Button>}
          <p className="px-1 text-[13px] leading-[18px] text-foreground/50">A sessão fica criptografada no seu servidor e só é usada para falar com a Viewx.</p>
        </form>
      )}
      {status.connected && <Button variant="destructive" className="w-full" onClick={() => setAsking(true)}><LogOut /> Desconectar a Viewx</Button>}
      <ConfirmDialog open={asking} onOpenChange={setAsking} destructive loading={busy} title="Desconectar a Viewx?" description="A sessão sai do seu servidor. As leituras já feitas ficam." confirmLabel="Desconectar" onConfirm={() => void run(async () => { const s = await api.delete<ViewxStatus>('/api/settings/viewx'); setAsking(false); return s; }, 'Viewx desconectada')} />
    </div>
  );
}
