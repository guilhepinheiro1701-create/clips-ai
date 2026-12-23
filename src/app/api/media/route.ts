/**
 * The media library. GET lists it (?q=, ?kind=). POST adds to it: JSON with a
 * link or base64 data, or the raw bytes of a file with its name in
 * `x-file-name`. The import goes on in the background; `wait` (seconds) holds
 * the answer until it is done, up to a minute and a half.
 */
import { Readable } from 'node:stream';
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { importLink, importStream, listMedia, mediaDto, requireMedia, settle } from '@/services/media';

export const runtime = 'nodejs';
export const maxDuration = 600;

const meta = {
  name: z.string().trim().max(160).optional(),
  note: z.string().trim().max(1000).optional(),
  tags: z.array(z.string().max(60)).max(20).optional(),
};
const schema = z
  .object({
    ...meta,
    url: z.string().trim().url().max(2048).optional(),
    from: z.number().min(0).max(360_000).optional(),
    to: z.number().min(0).max(360_000).optional(),
    audioOnly: z.boolean().optional(),
    data: z.string().max(60_000_000).optional(),
    filename: z.string().trim().max(200).optional(),
    wait: z.number().min(0).max(90).default(0),
  })
  .refine((b) => Boolean(b.url) !== Boolean(b.data), 'Give a url or base64 data.');

export const GET = route(async ({ req, user }) => {
  const q = req.nextUrl.searchParams;
  const rows = await listMedia(user.id, { q: q.get('q') ?? undefined, kind: q.get('kind') ?? undefined, ids: q.get('ids')?.split(',').filter(Boolean) });
  return json({ media: await Promise.all(rows.map(mediaDto)) });
});

export const POST = route(async ({ req, user }) => {
  let row;
  let wait = 0;
  if ((req.headers.get('content-type') ?? '').includes('application/json')) {
    const body = await parseBody(req, schema);
    wait = body.wait;
    if (body.url) row = await importLink(user.id, { ...body, url: body.url });
    else {
      const bytes = Buffer.from(body.data!.replace(/^data:[^,]*,/, ''), 'base64');
      if (!bytes.length) throw errors.validation('data is not base64.');
      row = await importStream(user.id, Readable.from([bytes]), body.filename ?? 'upload', body);
    }
  } else {
    if (!req.body) throw errors.validation('The upload was empty.');
    const filename = decodeURIComponent(req.headers.get('x-file-name') ?? 'upload');
    row = await importStream(user.id, Readable.fromWeb(req.body as never), filename);
  }
  await settle(row.id, wait);
  return json({ media: await mediaDto(await requireMedia(user.id, row.id)) }, { status: 201 });
}, { rateLimit: 'upload' });
