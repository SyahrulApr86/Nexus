import "server-only";
import { HttpError } from "@/lib/session";
import { RemoteError, fetchRemote, type FetchOptions } from "./remote";
import { FILE_TYPES, servedInline, sniffType } from "./sniff";

/*
 * Images from other sites shown in a note (`![](https://…)`), downloaded by the server so the
 * reader's browser never contacts the other site. The download has the same guards as an import
 * from a link (./remote.ts), and only bytes that are an image are passed on.
 *
 * Results are kept in memory, per user (so one user cannot tell what another has opened): pictures
 * for a day within a fixed budget, failures for a minute. The browser keeps its own copy on top.
 */

export const REMOTE_IMAGE_LIMITS = {
  fileBytes: 10 * 1024 * 1024,
  cacheBytes: 64 * 1024 * 1024,
  cacheMs: 24 * 60 * 60_000,
  failureMs: 60_000,
  /** Failures remembered at most. */
  failures: 1000,
  /** Downloads at a time per user; the rest wait their turn. */
  parallel: 6,
} as const;

export type RemoteImage = { bytes: Uint8Array<ArrayBuffer>; mime: string; inline: boolean };

const images = new Map<string, RemoteImage & { until: number }>();
let imagesBytes = 0;
const failures = new Map<string, { status: number; message: string; until: number }>();
const pending = new Map<string, Promise<RemoteImage>>();
const turns = new Map<string, { active: number; waiting: (() => void)[] }>();

function drop(key: string) {
  const hit = images.get(key);
  if (!hit) return;
  images.delete(key);
  imagesBytes -= hit.bytes.byteLength;
}

function keep(key: string, image: RemoteImage) {
  drop(key);
  images.set(key, { ...image, until: Date.now() + REMOTE_IMAGE_LIMITS.cacheMs });
  imagesBytes += image.bytes.byteLength;
  // Oldest use first: a hit moves its entry to the end.
  for (const k of images.keys()) {
    if (imagesBytes <= REMOTE_IMAGE_LIMITS.cacheBytes) break;
    drop(k);
  }
}

async function inTurn<T>(userId: string, run: () => Promise<T>): Promise<T> {
  const t = turns.get(userId) ?? { active: 0, waiting: [] };
  turns.set(userId, t);
  // A finished download hands its place to the next one waiting, so `active` stays as it is.
  if (t.active >= REMOTE_IMAGE_LIMITS.parallel) await new Promise<void>((go) => t.waiting.push(go));
  else t.active++;
  try {
    return await run();
  } finally {
    const next = t.waiting.shift();
    if (next) next();
    else if (--t.active === 0) turns.delete(userId);
  }
}

async function download(url: string, opts: Omit<FetchOptions, "maxBytes">): Promise<RemoteImage> {
  const file = await fetchRemote(url, { ...opts, maxBytes: REMOTE_IMAGE_LIMITS.fileBytes });
  const type = sniffType(file.bytes);
  if (!type || FILE_TYPES[type].kind !== "image") throw new RemoteError("That link is not an image", 415);
  const { mime } = FILE_TYPES[type];
  return { bytes: new Uint8Array(file.bytes), mime, inline: servedInline(mime) };
}

/** The image at `url` for `userId`. Throws HttpError with the statuses of fetchRemote, 415 when it is not an image. */
export async function remoteImage(userId: string, url: string, opts: Omit<FetchOptions, "maxBytes"> = {}): Promise<RemoteImage> {
  const key = `${userId}\0${url}`;
  const now = Date.now();
  const hit = images.get(key);
  if (hit && hit.until > now) {
    images.delete(key);
    images.set(key, hit);
    return hit;
  }
  const failed = failures.get(key);
  if (failed && failed.until > now) throw new HttpError(failed.status, failed.message);

  let job = pending.get(key);
  if (!job) {
    job = inTurn(userId, () => download(url, opts))
      .then((image) => {
        keep(key, image);
        return image;
      })
      .catch((err: unknown) => {
        if (!(err instanceof RemoteError)) throw err;
        failures.delete(key);
        failures.set(key, { status: err.status, message: err.message, until: Date.now() + REMOTE_IMAGE_LIMITS.failureMs });
        if (failures.size > REMOTE_IMAGE_LIMITS.failures) failures.delete(failures.keys().next().value!);
        throw new HttpError(err.status, err.message);
      })
      .finally(() => pending.delete(key));
    pending.set(key, job);
  }
  return job;
}
