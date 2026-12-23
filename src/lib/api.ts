/**
 * Route-handler plumbing: consistent JSON shapes, auth, validation, rate limits
 * and error mapping in one place so no individual route has to remember them.
 */
import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { AppError, toAppError, errors } from './errors';
import { inPortuguese } from './errors-pt';
import { requireUser, type SessionUser } from './auth';
import { checkRateLimit, type RateLimitKind } from './rate-limit';
import { serializeBigInt } from './db';

export function json<T>(data: T, init?: ResponseInit): NextResponse {
  return NextResponse.json(serializeBigInt(data), init);
}

export function errorResponse(err: unknown): NextResponse {
  const appError = toAppError(err);

  if (appError.status >= 500) {
    // Server-side faults are worth a log line; client mistakes are not.
    console.error('[api]', appError.code, appError.message, appError.cause ?? '');
  }

  const headers: Record<string, string> = {};
  if (appError.code === 'rate_limited') {
    const details = appError.details as { retryAfterSec?: number } | undefined;
    if (details?.retryAfterSec) headers['retry-after'] = String(details.retryAfterSec);
  }

  const body = appError.toJSON();
  body.error.message = inPortuguese(appError.message);
  body.error.action = inPortuguese(appError.action) ?? undefined;
  return NextResponse.json(body, { status: appError.status, headers });
}

export interface HandlerContext<TParams = Record<string, string>> {
  req: NextRequest;
  user: SessionUser;
  params: TParams;
}

export interface RouteOptions {
  rateLimit?: RateLimitKind;
  /** Set false for public endpoints such as login. */
  auth?: boolean;
}

type Handler<TParams> = (ctx: HandlerContext<TParams>) => Promise<NextResponse> | NextResponse;

/**
 * Wrap a route handler with auth + rate limiting + error mapping.
 * `params` is a promise in Next 15, so it is awaited here once.
 */
export function route<TParams extends Record<string, string> = Record<string, string>>(
  handler: Handler<TParams>,
  options: RouteOptions = {},
) {
  // Next 15 always passes a context whose `params` is a promise, even for
  // routes with no dynamic segments (where it resolves to `{}`).
  return async (req: NextRequest, context: { params: Promise<TParams> }) => {
    try {
      const user = options.auth === false ? ({} as SessionUser) : await requireUser();

      if (options.rateLimit) {
        const identifier = user?.id ?? clientIdentifier(req);
        const result = await checkRateLimit(options.rateLimit, identifier);
        if (!result.allowed) throw errors.rateLimited(result.retryAfterSec);
      }

      const params = ((await context?.params) ?? {}) as TParams;
      return await handler({ req, user, params });
    } catch (err) {
      return errorResponse(err);
    }
  };
}

/** Public route: same plumbing, no session required. */
export function publicRoute<TParams extends Record<string, string> = Record<string, string>>(
  handler: (ctx: { req: NextRequest; params: TParams }) => Promise<NextResponse> | NextResponse,
  options: { rateLimit?: RateLimitKind } = {},
) {
  return async (req: NextRequest, context: { params: Promise<TParams> }) => {
    try {
      if (options.rateLimit) {
        const result = await checkRateLimit(options.rateLimit, clientIdentifier(req));
        if (!result.allowed) throw errors.rateLimited(result.retryAfterSec);
      }
      const params = ((await context?.params) ?? {}) as TParams;
      return await handler({ req, params });
    } catch (err) {
      return errorResponse(err);
    }
  };
}

export function clientIdentifier(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0]!.trim();
  return req.headers.get('x-real-ip') ?? 'anonymous';
}

/** Parse a JSON body against a schema, turning failures into 422s. */
export async function parseBody<T extends z.ZodTypeAny>(req: NextRequest, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw errors.validation('Request body must be valid JSON.');
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError('validation_error', formatZodError(parsed.error), {
      details: parsed.error.flatten().fieldErrors,
    });
  }
  return parsed.data;
}

export function parseQuery<T extends z.ZodTypeAny>(req: NextRequest, schema: T): z.infer<T> {
  const raw = Object.fromEntries(req.nextUrl.searchParams.entries());
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError('validation_error', formatZodError(parsed.error), {
      details: parsed.error.flatten().fieldErrors,
    });
  }
  return parsed.data;
}

function formatZodError(error: z.ZodError): string {
  const first = error.issues[0];
  if (!first) return 'Invalid request.';
  const path = first.path.join('.');
  return path ? `${path}: ${first.message}` : first.message;
}

/** Shared pagination contract. */
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export function paginated<T>(items: T[], total: number, page: number, pageSize: number) {
  return {
    items,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      hasMore: page * pageSize < total,
    },
  };
}
