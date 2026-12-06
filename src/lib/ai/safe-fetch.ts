import "server-only";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { checkedLookup, isBlockedAddress, refusedAddress, systemResolver, type Resolver } from "@/lib/attachments/remote";

/*
 * The fetch the provider SDKs use. A user picks the base URL, so every request goes through the
 * same SSRF guard as importing an image by link (src/lib/attachments/remote.ts): the host is
 * resolved by us, every address is checked against the blocked ranges, and the socket connects only
 * to a checked address (no rebinding window). Redirects are not followed: an API answering with one
 * is reported as an error. The response body is streamed, never buffered.
 */

export type GuardOptions = {
  resolve?: Resolver;
  isBlocked?: (address: string) => boolean;
};

export class GuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GuardError";
  }
}

function bodyOf(body: RequestInit["body"]): Buffer | undefined {
  if (body == null) return undefined;
  if (typeof body === "string") return Buffer.from(body, "utf8");
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (body instanceof ArrayBuffer) return Buffer.from(new Uint8Array(body));
  if (body instanceof URLSearchParams) return Buffer.from(body.toString(), "utf8");
  throw new GuardError("Unsupported request body");
}

export function guardedFetch(opts: GuardOptions = {}): typeof fetch {
  const resolve = opts.resolve ?? systemResolver;
  const isBlocked = opts.isBlocked ?? isBlockedAddress;

  return (async (input: string | URL | Request, init: RequestInit = {}) => {
    const req0 = input instanceof Request ? input : null;
    const url = new URL(req0 ? req0.url : input.toString());
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new GuardError("Only http(s) is allowed");
    const method = (init.method ?? req0?.method ?? "GET").toUpperCase();
    const headers = new Headers(init.headers ?? req0?.headers);
    const payload = init.body !== undefined ? bodyOf(init.body) : req0 ? Buffer.from(await req0.arrayBuffer()) : undefined;
    const signal = init.signal ?? req0?.signal ?? undefined;
    if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");

    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) && isBlocked(host)) throw refusedAddress();

    const flat: Record<string, string> = {};
    headers.forEach((v, k) => (flat[k] = v));
    if (payload) flat["content-length"] = String(payload.length);

    return await new Promise<Response>((done, fail) => {
      const mod = url.protocol === "https:" ? https : http;
      const req = mod.request(
        url,
        { method, headers: flat, lookup: isIP(host) ? undefined : checkedLookup(host, resolve, isBlocked), agent: false },
        (res) => {
          const h = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (v === undefined) continue;
            for (const one of Array.isArray(v) ? v : [v]) h.append(k, one);
          }
          const status = res.statusCode ?? 502;
          const empty = method === "HEAD" || status === 204 || status === 304;
          if (empty) res.resume();
          done(
            new Response(empty ? null : (Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>), {
              status,
              statusText: res.statusMessage,
              headers: h,
            }),
          );
        },
      );
      const onAbort = () => req.destroy(signal?.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError"));
      signal?.addEventListener("abort", onAbort, { once: true });
      req.on("error", (err) => {
        signal?.removeEventListener("abort", onAbort);
        fail(err);
      });
      req.on("close", () => signal?.removeEventListener("abort", onAbort));
      if (payload) req.write(payload);
      req.end();
    });
  }) as typeof fetch;
}
