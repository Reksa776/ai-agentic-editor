import { subscribe } from '@/lib/events';

export const runtime = 'nodejs';
/** A keep-alive comment resets nginx's 60s `proxy_read_timeout`, so the stream is never cut mid-run. */
const KEEPALIVE_MS = 15_000;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
        }
      };
      const listener = (event: { type: string; data: unknown }) =>
        send(`event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`);

      send(': connected\n\n');
      const off = subscribe(id, listener);
      // Buffered proxies only flush on writes: an idle stream would otherwise time out at 60s.
      const keepalive = setInterval(() => send(`: ping ${Date.now()}\n\n`), KEEPALIVE_MS);
      keepalive.unref?.();

      const stop = () => {
        if (closed) return;
        closed = true;
        clearInterval(keepalive);
        off();
        controller.close();
      };
      cleanup = stop;
      req.signal.addEventListener('abort', stop);
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      // `no-transform` + X-Accel-Buffering keep nginx from buffering events until the buffer fills.
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
