import "server-only";
import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/*
 * Downloading an image a user pasted by URL (POST /api/attachments/import-url), without letting the
 * server be used to reach anything it should not (SSRF):
 * - only http: and https: on their default ports (80, 443);
 * - the host is resolved by us and EVERY address is checked against the blocked ranges below
 *   (loopback, private, link-local, CGNAT, multicast, reserved, cloud metadata, IPv4-mapped and
 *   NAT64/6to4/Teredo forms of them). The socket then connects to an address we checked: the check
 *   is the `lookup` of the request itself, so a DNS answer cannot change between check and connect
 *   (no rebinding window). An IP literal host is checked the same way;
 * - redirects are followed by hand, at most MAX_REDIRECTS, each one checked again;
 * - one deadline for the whole download, and the body is streamed with a byte cap.
 */

export const REMOTE_LIMITS = { maxRedirects: 3, timeoutMs: 15_000 } as const;

// Two lists: a BlockList checks an IPv4 address against its IPv6 rules too (as ::ffff:a.b.c.d), so
// one list holding ::ffff:0:0/96 would block every IPv4 address.
const blocked4 = new BlockList();
const blocked6 = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const)
  blocked4.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
  ["::", 128], ["::1", 128], ["::ffff:0:0", 96], ["::", 96] /* IPv4-compatible */, ["64:ff9b::", 96], ["64:ff9b:1::", 48],
  ["100::", 64], ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const)
  blocked6.addSubnet(net, prefix, "ipv6");

/** True for an address the server must never connect to on a user's behalf. */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return blocked4.check(address, "ipv4");
  if (family === 6) return blocked6.check(address.replace(/%.*$/, ""), "ipv6");
  return true; // not an address at all
}

export class RemoteError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export type Resolver = (host: string) => Promise<{ address: string; family: number }[]>;

export const systemResolver: Resolver = (host) =>
  new Promise((resolve, reject) =>
    dnsLookup(host, { all: true, verbatim: true }, (err, addrs) => (err ? reject(err) : resolve(addrs))),
  );

/** The refusal for an address in the blocked ranges. */
export const refusedAddress = () => new RemoteError("Nexus does not download from that address", 403);

/**
 * The `lookup` a socket uses so that it connects only to a checked address: resolve `host`, refuse
 * if ANY answer is blocked, then hand the checked answers to the socket. Because this runs as the
 * request's own lookup, a DNS answer cannot change between the check and the connect. Shared with
 * the assistant's provider requests (src/lib/ai/safe-fetch.ts).
 */
export function checkedLookup(host: string, resolve: Resolver, isBlocked: (address: string) => boolean): LookupFunction {
  return (_name, options, cb) => {
    resolve(host)
      .then((addrs) => {
        if (!addrs.length) return cb(Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }), "", 4);
        if (addrs.some((a) => isBlocked(a.address))) return cb(refusedAddress(), "", 4);
        if ((options as { all?: boolean }).all) return (cb as unknown as (e: null, a: typeof addrs) => void)(null, addrs);
        cb(null, addrs[0].address, addrs[0].family);
      })
      .catch((err: Error) => cb(err, "", 4));
  };
}

export type FetchOptions = {
  maxBytes: number;
  /** Tests point names at a local server; production uses the system resolver. */
  resolve?: Resolver;
  /** Tests allow their local server; production blocks the ranges above. */
  isBlocked?: (address: string) => boolean;
  timeoutMs?: number;
  /** Tests run a local server on a random port. */
  allowAnyPort?: boolean;
};

export type RemoteFile = { bytes: Uint8Array; contentType: string; finalUrl: URL };

/** Parses and checks a user-given URL: http(s), default port, no credentials. */
export function checkRemoteUrl(raw: string, allowAnyPort = false): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new RemoteError("That is not a valid link", 400);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new RemoteError("Only http and https links can be downloaded", 400);
  if (url.username || url.password) throw new RemoteError("Links with a user name or password are not downloaded", 400);
  if (!allowAnyPort && url.port !== "") throw new RemoteError("Only links on the standard ports (80, 443) can be downloaded", 400);
  return url;
}

/**
 * GETs `raw` with the protections above. Throws RemoteError (400 bad link, 403 refused address,
 * 413 too large, 415 not an image response, 502 the other server failed, 504 timeout).
 */
export async function fetchRemote(raw: string, opts: FetchOptions): Promise<RemoteFile> {
  const resolve = opts.resolve ?? systemResolver;
  const isBlocked = opts.isBlocked ?? isBlockedAddress;
  const deadline = Date.now() + (opts.timeoutMs ?? REMOTE_LIMITS.timeoutMs);
  let url = checkRemoteUrl(raw, opts.allowAnyPort);

  for (let hop = 0; ; hop++) {
    const res = await request(url, resolve, isBlocked, deadline, opts.maxBytes);
    if ("location" in res) {
      if (hop >= REMOTE_LIMITS.maxRedirects) throw new RemoteError("That link redirects too many times", 502);
      let next: URL;
      try {
        next = new URL(res.location, url);
      } catch {
        throw new RemoteError("That link redirects to an invalid address", 502);
      }
      url = checkRemoteUrl(next.href, opts.allowAnyPort);
      continue;
    }
    return { ...res, finalUrl: url };
  }
}

type Hop = { location: string } | { bytes: Uint8Array; contentType: string };

function request(url: URL, resolve: Resolver, isBlocked: (a: string) => boolean, deadline: number, maxBytes: number): Promise<Hop> {
  return new Promise<Hop>((done, fail) => {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const refuse = refusedAddress;
    const lookup = checkedLookup(host, resolve, isBlocked);

    if (isIP(host) && isBlocked(host)) return fail(refuse());

    const mod = url.protocol === "https:" ? https : http;
    const req = mod.request(
      url,
      {
        method: "GET",
        lookup: isIP(host) ? undefined : lookup,
        headers: { accept: "image/avif,image/webp,image/png,image/jpeg,image/gif,image/svg+xml;q=0.8", "user-agent": "Nexus image import" },
        // No connection reuse: every hop gets its own checked socket.
        agent: false,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return finish(() => done({ location: res.headers.location! }));
        }
        if (status < 200 || status >= 300) {
          res.resume();
          return finish(() => fail(new RemoteError(`The other server answered ${status}`, 502)));
        }
        const declared = Number(res.headers["content-length"] ?? NaN);
        if (Number.isFinite(declared) && declared > maxBytes) {
          res.destroy();
          return finish(() => fail(new RemoteError("That image is too large", 413)));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            res.destroy();
            finish(() => fail(new RemoteError("That image is too large", 413)));
            return;
          }
          chunks.push(c);
        });
        res.on("end", () =>
          finish(() => done({ bytes: new Uint8Array(Buffer.concat(chunks)), contentType: String(res.headers["content-type"] ?? "") })),
        );
        res.on("error", () => finish(() => fail(new RemoteError("The download was cut off", 502))));
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      finish(() => fail(new RemoteError("The other server took too long", 504)));
    }, Math.max(0, deadline - Date.now()));
    req.on("error", (err) =>
      finish(() => fail(err instanceof RemoteError ? err : new RemoteError("Nexus couldn’t reach that server", 502))),
    );
    req.end();
  });
}
