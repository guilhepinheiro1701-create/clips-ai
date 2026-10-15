/**
 * The only limits left are the ones this machine sets for itself.
 *
 * ClipForge is a personal tool: there are no plans, monthly quotas or storage
 * caps. `UPLOAD_LIMIT_BYTES` and `SOURCE_LIMIT_SEC` in `.env` are optional
 * guards for a small disk; 0 (the default) means no limit. The old
 * MAX_UPLOAD_BYTES / MAX_VIDEO_DURATION_SEC are ignored on purpose.
 */
import { env } from './env';

export interface HostLimits {
  /** Largest upload or import, in bytes. */
  maxUploadBytes: number;
  /** Longest source video, and the most stream a VOD project downloads. */
  maxVideoDurationSec: number;
}

/** Stands for "no limit" wherever a number is compared against. */
export const NO_LIMIT = Number.MAX_SAFE_INTEGER;

export function hostLimits(): HostLimits {
  return {
    maxUploadBytes: env.UPLOAD_LIMIT_BYTES > 0 ? env.UPLOAD_LIMIT_BYTES : NO_LIMIT,
    maxVideoDurationSec: env.SOURCE_LIMIT_SEC > 0 ? env.SOURCE_LIMIT_SEC : NO_LIMIT,
  };
}

/** The limits as the browser sees them: null for "no limit". */
export function publicLimits(): { maxUploadBytes: number | null; maxVideoDurationSec: number | null } {
  const l = hostLimits();
  return {
    maxUploadBytes: l.maxUploadBytes === NO_LIMIT ? null : l.maxUploadBytes,
    maxVideoDurationSec: l.maxVideoDurationSec === NO_LIMIT ? null : l.maxVideoDurationSec,
  };
}
