import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Clamp `n` into [min, max]. */
export function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

/** Round to `digits` decimal places, avoiding float dust like 0.30000000000000004. */
export function round(n: number, digits = 3) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** `1:02.400` — used on the editor timeline where frames matter. */
export function formatTimecode(seconds: number, decimals = 2): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toFixed(decimals).padStart(decimals > 0 ? 3 + decimals : 2, '0')}`;
}

export function formatBytes(bytes: number | bigint, decimals = 1): string {
  const n = typeof bytes === 'bigint' ? Number(bytes) : bytes;
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : decimals)} ${units[i]}`;
}

export function formatRelativeTime(date: Date | string | number): string {
  const d = new Date(date);
  const diff = Date.now() - d.getTime();
  const abs = Math.abs(diff);
  const min = 60_000;
  const hour = 60 * min;
  const day = 24 * hour;

  if (abs < min) return 'agora';
  if (abs < hour) {
    const v = Math.round(abs / min);
    return diff > 0 ? `há ${v} min` : `em ${v} min`;
  }
  if (abs < day) {
    const v = Math.round(abs / hour);
    return diff > 0 ? `há ${v} h` : `em ${v} h`;
  }
  if (abs < 7 * day) {
    const v = Math.round(abs / day);
    return diff > 0 ? `há ${v} ${v === 1 ? 'dia' : 'dias'}` : `em ${v} ${v === 1 ? 'dia' : 'dias'}`;
  }
  return d.toLocaleDateString('pt-BR', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

/** Deterministic id for things that don't need cryptographic randomness. */
export function shortId(prefix = ''): string {
  const s = Math.random().toString(36).slice(2, 10);
  return prefix ? `${prefix}_${s}` : s;
}

export function slugify(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** Overlap between two [start, end) ranges, in seconds. */
export function overlapSeconds(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

/** Intersection-over-union of two time ranges. */
export function timeIoU(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  const inter = overlapSeconds(aStart, aEnd, bStart, bEnd);
  if (inter <= 0) return 0;
  const union = Math.max(aEnd, bEnd) - Math.min(aStart, bStart);
  return union > 0 ? inter / union : 0;
}

export function unique<T>(arr: T[]): T[] {
  return Array.from(new Set(arr));
}

export function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** Fisher-Yates using a seeded PRNG so demo data is stable across runs. */
export function seededShuffle<T>(arr: T[], seed: number): T[] {
  const out = [...arr];
  let s = seed >>> 0 || 1;
  const next = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function percent(value: number, total: number): number {
  if (!total) return 0;
  return clamp((value / total) * 100, 0, 100);
}
