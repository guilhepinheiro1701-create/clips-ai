'use client';

/**
 * Turning a storage key into a URL the browser can load.
 *
 * With the local driver the app serves files from its own route, so a plain
 * path works and the session cookie authorises it. With S3 the server has to
 * presign, so we ask for it. Keeping that decision here means no component
 * needs to know which driver is configured.
 */
import { api } from './api';

const cache = new Map<string, { url: string; expiresAt: number }>();

export function localFileUrl(key: string): string {
  return `/api/files/${key.split('/').map(encodeURIComponent).join('/')}`;
}

export async function signedUrl(key: string, kind: 'render' | 'export', id: string): Promise<string> {
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now() + 30_000) return cached.url;

  if (kind === 'render') {
    const data = await api.get<{ render: { url: string | null } }>(`/api/renders/${id}`);
    if (!data.render.url) throw new Error('That render has no output file.');
    cache.set(key, { url: data.render.url, expiresAt: Date.now() + 55 * 60_000 });
    return data.render.url;
  }

  const data = await api.post<{ url: string; expiresAt: string }>(`/api/exports/${id}/download`);
  cache.set(key, { url: data.url, expiresAt: new Date(data.expiresAt).getTime() });
  return data.url;
}

/** Trigger a browser download without navigating away from the app. */
export function downloadUrl(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
