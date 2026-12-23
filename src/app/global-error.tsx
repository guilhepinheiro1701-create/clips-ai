'use client';

/** The last line of defence: the root layout itself failed. Plain HTML, no app styles. */
const button = { padding: '12px 22px', borderRadius: 999, border: 0, font: 'inherit', fontWeight: 500, cursor: 'pointer' } as const;

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="pt-BR">
      <body style={{ fontFamily: 'Inter, system-ui, sans-serif', padding: '20vh 1.5rem', maxWidth: 520, margin: '0 auto', background: '#0b0b0c', color: '#f2f2f3' }}>
        <h1 style={{ fontSize: 28, fontWeight: 600, letterSpacing: '-0.028em' }}>O ClipForge parou aqui</h1>
        <p style={{ color: 'rgb(255 255 255 / .7)', lineHeight: 1.5 }}>{(!error.digest && error.message) || 'Algo inesperado deu errado.'}</p>
        <div style={{ display: 'flex', gap: 10, marginTop: 24 }}>
          <button onClick={reset} style={{ ...button, background: '#f2f2f3', color: '#0b0b0c' }}>Tentar de novo</button>
          <button onClick={() => window.location.reload()} style={{ ...button, background: 'rgb(255 255 255 / .1)', color: 'inherit' }}>Recarregar</button>
        </div>
      </body>
    </html>
  );
}
