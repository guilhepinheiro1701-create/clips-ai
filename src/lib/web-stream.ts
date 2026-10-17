/**
 * A Node stream as a web ReadableStream, for Response bodies.
 *
 * `Readable.toWeb` throws "Invalid state: Controller is already closed" as
 * an *uncaught exception* when the browser abandons a request mid-file —
 * which a video player does on every seek, and every page change does to a
 * download in flight. Each one printed a stack trace to the server log. This
 * adapter stops reading the file the moment the reader goes away, and never
 * touches a controller that is done.
 */
import type { Readable } from 'node:stream';

export function webStreamFrom(node: Readable): ReadableStream<Uint8Array> {
  let done = false;
  const finish = () => {
    done = true;
    node.removeAllListeners('data');
  };
  return new ReadableStream<Uint8Array>({
    start(controller) {
      node.on('data', (chunk: Buffer | string) => {
        if (done) return;
        try {
          controller.enqueue(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : new Uint8Array(chunk));
        } catch {
          finish();
          node.destroy();
          return;
        }
        // Backpressure: stop reading until the response asks for more.
        if ((controller.desiredSize ?? 1) <= 0) node.pause();
      });
      node.once('end', () => {
        if (done) return;
        finish();
        try {
          controller.close();
        } catch {
          // The reader left first.
        }
      });
      node.once('error', (err) => {
        if (done) return;
        finish();
        try {
          controller.error(err);
        } catch {
          // The reader left first.
        }
      });
    },
    pull() {
      if (!done) node.resume();
    },
    cancel() {
      finish();
      node.destroy();
    },
  });
}
