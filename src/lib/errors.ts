/**
 * The app's error taxonomy.
 *
 * Every failure the user can hit gets a stable `code` and a message written for
 * a human. API routes turn these into JSON; the UI maps codes to recovery
 * actions. Nothing ever surfaces a raw stack trace or a "Something went wrong".
 */
export type ErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'validation_error'
  | 'conflict'
  | 'rate_limited'
  | 'upload_failed'
  | 'invalid_format'
  | 'file_too_large'
  | 'video_too_long'
  | 'no_audio'
  | 'ffmpeg_unavailable'
  | 'importer_unavailable'
  | 'transcription_failed'
  | 'ai_unavailable'
  | 'analysis_failed'
  | 'render_failed'
  | 'storage_unavailable'
  | 'job_cancelled'
  | 'quota_exceeded'
  | 'internal_error';

const STATUS: Record<ErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  validation_error: 422,
  conflict: 409,
  rate_limited: 429,
  upload_failed: 400,
  invalid_format: 415,
  file_too_large: 413,
  video_too_long: 422,
  no_audio: 422,
  ffmpeg_unavailable: 503,
  importer_unavailable: 503,
  transcription_failed: 502,
  ai_unavailable: 503,
  analysis_failed: 500,
  render_failed: 500,
  storage_unavailable: 503,
  job_cancelled: 409,
  quota_exceeded: 402,
  internal_error: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;
  /** Shown to the user as the next thing they can do about it. */
  readonly action?: string;
  readonly retryable: boolean;

  constructor(
    code: ErrorCode,
    message: string,
    options: { details?: unknown; action?: string; retryable?: boolean; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = 'AppError';
    this.code = code;
    this.status = STATUS[code] ?? 500;
    this.details = options.details;
    this.action = options.action;
    this.retryable = options.retryable ?? ['rate_limited', 'ai_unavailable', 'transcription_failed', 'storage_unavailable', 'render_failed'].includes(code);
  }

  toJSON() {
    return {
      error: {
        code: this.code,
        message: this.message,
        action: this.action,
        retryable: this.retryable,
        details: this.details,
      },
    };
  }
}

export const errors = {
  unauthorized: (message = 'You need to sign in to do that.') =>
    new AppError('unauthorized', message, { action: 'Sign in and try again.' }),
  forbidden: (message = 'You do not have access to this resource.') =>
    new AppError('forbidden', message),
  notFound: (what = 'Resource') => new AppError('not_found', `${what} not found.`),
  validation: (message: string, details?: unknown) =>
    new AppError('validation_error', message, { details }),
  conflict: (message: string) => new AppError('conflict', message),
  rateLimited: (retryAfterSec: number) =>
    new AppError('rate_limited', `Too many requests. Try again in ${retryAfterSec}s.`, {
      details: { retryAfterSec },
      action: 'Wait a moment before retrying.',
    }),
  internal: (message = 'Something failed on our side.', cause?: unknown) =>
    new AppError('internal_error', message, { cause }),
};

/** Normalise anything thrown into an AppError. */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;

  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: string }).code;
    // Prisma known request errors.
    if (code === 'P2002') return new AppError('conflict', 'That record already exists.');
    if (code === 'P2025') return new AppError('not_found', 'Record not found.');
    if (code === 'P1001' || code === 'P1002') {
      return new AppError('storage_unavailable', 'The database is unreachable. Check DATABASE_URL and that Postgres is running.', {
        action: 'Start PostgreSQL, then retry.',
      });
    }
  }

  const message = err instanceof Error ? err.message : String(err);
  return new AppError('internal_error', message || 'Unexpected error', { cause: err });
}

/** Human-facing copy for each code, used by the UI's error surfaces. */
export const ERROR_COPY: Record<ErrorCode, { title: string; hint: string }> = {
  unauthorized: { title: 'Sign in required', hint: 'Your session expired. Sign in again to continue.' },
  forbidden: { title: 'No access', hint: 'This belongs to another account.' },
  not_found: { title: 'Not found', hint: 'It may have been deleted.' },
  validation_error: { title: 'Check your input', hint: 'One of the fields is not valid.' },
  conflict: { title: 'Already in progress', hint: 'This action is already running — wait for it to finish.' },
  rate_limited: { title: 'Slow down', hint: 'You have made too many requests in a short window.' },
  upload_failed: { title: 'Upload failed', hint: 'The transfer was interrupted. Try uploading again.' },
  invalid_format: { title: 'Unsupported file', hint: 'Upload an MP4, MOV, WebM, MKV or AVI file.' },
  file_too_large: { title: 'File too large', hint: 'Compress the video or raise MAX_UPLOAD_BYTES.' },
  video_too_long: { title: 'Video too long', hint: 'Trim the source or raise MAX_VIDEO_DURATION_SEC.' },
  no_audio: { title: 'No audio track', hint: 'Clip detection needs speech. Upload a video with audio.' },
  ffmpeg_unavailable: { title: 'ffmpeg unavailable', hint: 'Install ffmpeg or set FFMPEG_PATH, then retry the job.' },
  importer_unavailable: { title: 'Importer unavailable', hint: 'Install yt-dlp to import from a video platform, or upload the file directly.' },
  transcription_failed: { title: 'Transcription failed', hint: 'The speech provider returned an error. Retry the job.' },
  ai_unavailable: { title: 'AI provider unavailable', hint: 'Analysis fell back to the built-in engine.' },
  analysis_failed: { title: 'Analysis failed', hint: 'Retry the job — the transcript is kept, so it resumes quickly.' },
  render_failed: { title: 'Render failed', hint: 'Check the job logs, then retry the render.' },
  storage_unavailable: { title: 'Storage unavailable', hint: 'The storage backend could not be reached.' },
  job_cancelled: { title: 'Cancelled', hint: 'This job was cancelled.' },
  quota_exceeded: { title: 'Plan limit reached', hint: 'Upgrade your plan to process more videos this month.' },
  internal_error: { title: 'Unexpected error', hint: 'Something failed on our side. The details are in the job logs.' },
};
