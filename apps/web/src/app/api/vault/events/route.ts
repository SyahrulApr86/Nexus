import { headers } from "next/headers";
import { subscribe, TooManyStreams, type LiveMessage } from "@/lib/live/hub";
import { assertSameOrigin, getSessionUser, handle, HttpError, resolveVaultId } from "@/lib/session";

/** Comment line sent while nothing happens, so proxies and the browser keep the stream open. */
const HEARTBEAT_MS = 20_000;
/** Browser reconnect delay after a dropped stream (EventSource `retry:`). */
const RETRY_MS = 3_000;
/**
 * A stream is closed after this long and the browser reconnects (with a full refresh). Bounds how
 * long a revoked session or deleted vault keeps receiving events.
 */
const MAX_STREAM_MS = 15 * 60_000;

/**
 * GET /api/vault/events?vault=<id> → text/event-stream of changes to one of the user's vaults
 * (src/lib/live/hub.ts). EventSource cannot send the X-Nexus-Vault header, so the vault comes as a
 * query parameter and is checked the same way. Session cookie only: an MCP bearer token is not a
 * session and gets 401.
 *
 * Events:
 *   event: changes   data: {"changes":[{vaultId, entity, op, id, path?, from?}, ...]}
 *   event: resync    data: {"reason":"overflow"|"reconnect"}   (refresh everything)
 *   event: ready     sent once at the start
 */
export async function GET(req: Request) {
  return handle(async () => {
    const h = await headers();
    assertSameOrigin(h);
    const user = await getSessionUser();
    if (!user) throw new HttpError(401, "Unauthorized");
    const vaultId = await resolveVaultId(user.id, new URL(req.url).searchParams.get("vault"));

    const encoder = new TextEncoder();
    let cleanup = () => {};
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        const write = (text: string) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(text));
          } catch {
            cleanup();
          }
        };
        const send = (msg: LiveMessage) => {
          const data = msg.type === "changes" ? { changes: msg.changes } : { reason: msg.reason };
          write(`id: ${msg.id}\nevent: ${msg.type}\ndata: ${JSON.stringify(data)}\n\n`);
        };
        let unsubscribe: () => void;
        try {
          unsubscribe = subscribe(user.id, vaultId, send);
        } catch (err) {
          if (err instanceof TooManyStreams) {
            // Inside the stream the status is already 200: tell the client and close. It backs off.
            controller.enqueue(encoder.encode(`event: limit\ndata: {}\n\n`));
            controller.close();
            return;
          }
          throw err;
        }
        const heartbeat = setInterval(() => write(`: keep-alive\n\n`), HEARTBEAT_MS);
        const expire = setTimeout(() => {
          cleanup();
        }, MAX_STREAM_MS);
        cleanup = () => {
          if (closed) return;
          closed = true;
          clearInterval(heartbeat);
          clearTimeout(expire);
          unsubscribe();
          req.signal.removeEventListener("abort", cleanup);
          try {
            controller.close();
          } catch {
            // Already closed or errored by the runtime.
          }
        };
        req.signal.addEventListener("abort", cleanup);
        // Padding past the 1 KiB some browsers buffer before showing the first event.
        write(`retry: ${RETRY_MS}\n:${" ".repeat(1024)}\n\nevent: ready\ndata: {}\n\n`);
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        // no-transform: Next's gzip (and Cloudflare) leave the stream alone instead of buffering it.
        "cache-control": "no-cache, no-store, no-transform",
        "x-accel-buffering": "no",
      },
    });
  });
}
