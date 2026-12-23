'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff } from 'lucide-react';
import { Labelled } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAsync } from '@/hooks/use-async';
import { api, ApiError } from '@/lib/client/api';

const WORDS = {
  login: { title: 'Bom te ver de novo', go: 'Entrar', ask: 'Ainda não tem conta?', other: 'Criar conta', href: '/signup' },
  signup: { title: 'Crie sua conta', go: 'Criar conta', ask: 'Já tem conta?', other: 'Entrar', href: '/login' },
} as const;

export function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const router = useRouter();
  const [shown, setShown] = useState(false);
  const [wrong, setWrong] = useState<Record<string, string[]>>({});
  const words = WORDS[mode];
  const fresh = mode === 'signup';

  const { run, pending, error } = useAsync(
    async (form: FormData) => {
      setWrong({});
      const of = (k: string) => String(form.get(k) ?? '');
      return api.post(`/api/auth/${mode}`, { ...(fresh ? { name: of('name') } : {}), email: of('email'), password: of('password') });
    },
    {
      toastOnError: false,
      onSuccess: () => {
        // `refresh` re-runs the server layouts so the shell sees the session.
        router.push('/dashboard');
        router.refresh();
      },
      onError: (err) => {
        if (err instanceof ApiError && err.details && typeof err.details === 'object') setWrong(err.details as Record<string, string[]>);
      },
    },
  );
  const problem = (k: string) => wrong[k]?.[0] && <span role="alert" className="text-destructive">{wrong[k]![0]}</span>;

  return (
    <>
      <h1 className="mt-6 text-center text-[30px] font-semibold leading-9 tracking-[-0.028em]">{words.title}</h1>
      <form noValidate className="glass mt-8 space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); void run(new FormData(e.currentTarget)); }}>
        {fresh && <Labelled label="Nome" htmlFor="name" hint={problem('name')}><Input id="name" name="name" autoComplete="name" required maxLength={80} aria-invalid={Boolean(wrong.name)} /></Labelled>}
        <Labelled label="E-mail" htmlFor="email" hint={problem('email')}><Input id="email" name="email" type="email" autoComplete="email" required aria-invalid={Boolean(wrong.email)} /></Labelled>
        <Labelled label="Senha" htmlFor="password" hint={problem('password') || (fresh && 'Pelo menos 8 caracteres')}>
          <div className="relative">
            <Input id="password" name="password" type={shown ? 'text' : 'password'} autoComplete={fresh ? 'new-password' : 'current-password'} required minLength={fresh ? 8 : undefined} className="pr-12" aria-invalid={Boolean(wrong.password)} />
            <button type="button" onClick={() => setShown((v) => !v)} aria-label={shown ? 'Esconder a senha' : 'Mostrar a senha'} className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-full text-muted-foreground hover:text-foreground">
              {shown ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
            </button>
          </div>
        </Labelled>
        {error && <p role="alert" className="px-4 text-[15px] leading-[21px] text-destructive">{error}</p>}
        <Button type="submit" size="lg" className="w-full" loading={pending}>{words.go}</Button>
      </form>
      <p className="mt-6 text-center text-[15px] text-muted-foreground">{words.ask} <Link href={words.href} className="font-medium text-tint hover:underline">{words.other}</Link></p>
    </>
  );
}
