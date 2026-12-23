/**
 * Where an upload link from the MCP (create_upload_link) points: the signed
 * token in the path is the only key, so a plain `curl -T file URL` works.
 */
import { Readable } from 'node:stream';
import type { NextRequest } from 'next/server';
import { errorResponse, json } from '@/lib/api';
import { env } from '@/lib/env';
import { AppError, errors } from '@/lib/errors';
import { DEFAULT_PROCESSING_OPTIONS } from '@/types';
import { importStream, mediaDto, readUploadToken, requireMedia, settle } from '@/services/media';

export const runtime = 'nodejs';
export const maxDuration = 600;

async function take(req: NextRequest, context: { params: Promise<{ token: string }> }) {
  try {
    const grant = env.SINGLE_USER ? readUploadToken((await context.params).token) : null;
    if (!grant) throw errors.forbidden('This upload link is invalid or has expired. Ask for a new one.');
    let source: Readable;
    let filename = decodeURIComponent(req.headers.get('x-file-name') ?? req.nextUrl.searchParams.get('name') ?? 'upload');
    if ((req.headers.get('content-type') ?? '').startsWith('multipart/form-data')) {
      const file = [...(await req.formData()).values()].find((v): v is File => typeof v !== 'string');
      if (!file) throw errors.validation('The form has no file.');
      filename = file.name || filename;
      source = Readable.fromWeb(file.stream() as never);
    } else {
      if (!req.body) throw errors.validation('Send the file as the request body.');
      source = Readable.fromWeb(req.body as never);
    }
    if (grant.project) return json(await asProject(source, filename, grant.name), { status: 201 });
    const row = await importStream(grant.userId, source, filename, grant);
    await settle(row.id, 45);
    const { url: _url, ...media } = await mediaDto(await requireMedia(grant.userId, row.id));
    return json({ media_id: media.id, media }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Straight into a new project, through the same upload the website uses, then analysed. */
async function asProject(source: Readable, filename: string, name?: string) {
  const base = `http://127.0.0.1:${process.env.PORT || 3000}/api/projects`;
  const send = async (path: string, init: RequestInit & { duplex?: 'half' }) => {
    const res = await fetch(base + path, { method: 'POST', ...init });
    const body = (await res.json().catch(() => ({}))) as { error?: { message?: string }; project?: { id: string } };
    if (!res.ok) throw new AppError('upload_failed', body.error?.message ?? `HTTP ${res.status}`);
    return body;
  };
  const asJson = (body: unknown) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { project } = await send('', asJson({ name: (name || filename.replace(/\.\w+$/, '')).slice(0, 120) || 'Upload', options: DEFAULT_PROCESSING_OPTIONS }));
  const id = project!.id;
  try {
    await send(`/${id}/upload`, { headers: { 'x-file-name': encodeURIComponent(filename), 'content-type': 'video/mp4' }, body: Readable.toWeb(source) as never, duplex: 'half' });
    await send(`/${id}/process`, asJson({}));
  } catch (err) {
    // No file, no project: an empty one would only be left lying in the list.
    await fetch(`${base}/${id}`, { method: 'DELETE' }).catch(() => null);
    throw err;
  }
  return { project_id: id, status: 'processing' };
}

export const PUT = take;
export const POST = take;
