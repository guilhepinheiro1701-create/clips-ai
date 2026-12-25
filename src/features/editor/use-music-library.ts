'use client';

/** The user's music tracks, for the editor's music picker. */
import { useCallback, useEffect, useState } from 'react';
import { api, uploadFile } from '@/lib/client/api';

export interface MusicTrackDto {
  id: string;
  name: string;
  durationSec: number;
  /** src/lib/music-moods.ts; empty for the owner's uploads. */
  moods: string[];
  credit: string;
  url: string;
}

export function useMusicLibrary() {
  const [tracks, setTracks] = useState<MusicTrackDto[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const data = await api.get<{ tracks: MusicTrackDto[] }>('/api/music');
      setTracks(data.tracks);
    } catch {
      // The picker shows an empty library; uploading still works.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const upload = useCallback(async (file: File, onProgress?: (f: number) => void) => {
    const data = (await uploadFile('/api/music', file, { onProgress })) as unknown as { track: MusicTrackDto };
    setTracks((prev) => [data.track, ...prev]);
    return data.track;
  }, []);

  const remove = useCallback(async (id: string) => {
    await api.delete(`/api/music/${id}`);
    setTracks((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return { tracks, loading, upload, remove, reload };
}
