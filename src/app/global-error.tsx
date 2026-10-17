'use client';

/** The last line of defence: the root layout itself failed. Plain HTML, no app styles. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', padding: '4rem 1.5rem', maxWidth: 560, margin: '0 auto' }}>
        <h1 style={{ fontSize: 20, fontWeight: 600 }}>ClipForge hit an error</h1>
        <p style={{ color: '#555', lineHeight: 1.5 }}>{error.message || 'Something unexpected went wrong.'}</p>
        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          <button onClick={reset} style={{ padding: '8px 14px', borderRadius: 6, border: '1px solid #ccc', background: '#111', color: '#fff' }}>
            Try again
          </button>
          <button onClick={() => window.location.reload()} style={{ padding: '8px 14px', borderRadius: 6, border: '1px solid #ccc', background: '#fff' }}>
            Reload
          </button>
        </div>
      </body>
    </html>
  );
}
