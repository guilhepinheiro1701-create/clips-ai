'use client';

/** The media library (footage, pictures, sounds) for the editor's panels and preview. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, uploadFile } from '@/lib/client/api';
import type { MediaInfo } from '@/lib/design/scene';
import type { MediaDto } from '@/services/media';

export type { MediaDto };

export function useMediaLibrary() {
  const [items, setItems] = useState<MediaDto[]>([]);
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    try {
      setItems((await api.get<{ media: MediaDto[] }>('/api/media')).media);
    } catch {
      // An empty library; importing still works and says what went wrong.
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => void reload(), [reload]);

  // Imports go on in the background: look again until they settle.
  const waiting = items.some((m) => m.status === 'processing');
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => document.visibilityState === 'visible' && void reload(), 2500);
    return () => clearInterval(timer);
  }, [waiting, reload]);

  const put = (media: MediaDto) => setItems((prev) => [media, ...prev.filter((m) => m.id !== media.id)]);
  const upload = useCallback(async (file: File, onProgress?: (f: number) => void) => {
    const { media } = (await uploadFile('/api/media', file, { onProgress })) as unknown as { media: MediaDto };
    put(media);
    return media;
  }, []);
  const importLink = useCallback(async (link: { url: string; from?: number; to?: number }) => {
    const { media } = await api.post<{ media: MediaDto }>('/api/media', link);
    put(media);
    return media;
  }, []);
  const remove = useCallback(async (id: string) => {
    await api.delete(`/api/media/${id}`);
    setItems((prev) => prev.filter((m) => m.id !== id));
  }, []);

  /** What the preview draws from. */
  const media = useMemo(
    () =>
      Object.fromEntries(
        items.flatMap((m) =>
          m.status === 'ready' && m.kind && m.url
            ? [[m.id, { kind: m.kind, width: m.width, height: m.height, durationSec: m.durationSec, hasAudio: m.hasAudio, url: m.url }] as const]
            : [],
        ),
      ) as Record<string, MediaInfo & { url: string }>,
    [items],
  );

  return { items, loaded, media, upload, importLink, remove, reload };
}
export type MediaLibrary = ReturnType<typeof useMediaLibrary>;
