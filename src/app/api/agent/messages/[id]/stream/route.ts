/** GET: the whole message as one JSON line, again at every change, until it is finished. */
import { NextResponse } from 'next/server';
import { route } from '@/lib/api';
import { watch } from '@/agent/lumi';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route<{ id: string }>(async ({ req, user, params }) => {
  const messages = watch(user.id, params.id, req.signal);
  // The first one before answering, so a message that does not exist is a 404 and not an empty stream.
  const first = await messages.next();
  const line = (m: unknown) => new TextEncoder().encode(`${JSON.stringify(m)}\n`);
  let sent = false;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = sent ? await messages.next() : first;
        sent = true;
        if (next.done) controller.close();
        else controller.enqueue(line(next.value));
      } catch {
        controller.close();
      }
    },
    cancel: () => void messages.return(undefined),
  });
  return new NextResponse(body, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' } });
});
