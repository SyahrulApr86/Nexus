/**
 * Images from other sites (`![](https://…)`). The app's CSP keeps images same-origin, so the page
 * never asks the other site itself: a lookup with a `remoteImage` resolver points the <img> at the
 * Nexus server, which downloads the picture (GET /api/images/remote). Only the workspace's lookup
 * has one; without it (share page, assistant chat) a remote image stays a plain link.
 */
import type { AttachmentLookup } from "./attachments";

/** The absolute URL of a remote image source (`https://…`, `http://…`, `//host/…`), or null for anything else. */
export function remoteImageHref(src: string): string | null {
  if (!/^(?:https?:)?\/\//i.test(src)) return null;
  try {
    const url = new URL(src.startsWith("//") ? `https:${src}` : src);
    return url.username || url.password ? null : url.href;
  } catch {
    return null;
  }
}

/** Where the server serves the picture at `href`. */
export const REMOTE_IMAGE_PATH = "/api/images/remote";
export const remoteImageUrl = (href: string) => `${REMOTE_IMAGE_PATH}?url=${encodeURIComponent(href)}`;

/** `lookup`, also resolving remote images: `remoteImage` gives the URL to show, or null to show a link. */
export function withRemoteImages(
  lookup: AttachmentLookup,
  remoteImage: (href: string) => string | null = remoteImageUrl,
): AttachmentLookup {
  return Object.assign((target: string) => lookup(target), { remoteImage });
}

/**
 * Puts a link to the original in place of each remote image under `root` that fails to load (the
 * other site is gone, refuses, or sends something that is not an image). Call it in the same task
 * that inserts the HTML. Returns the cleanup.
 */
export function linkFailedImages(root: HTMLElement): () => void {
  const onError = (e: Event) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement)) return;
    const href = img.dataset.remoteSrc;
    if (!href) return;
    const inLink = !!img.closest("a"); // links never nest
    const stand = document.createElement(inLink ? "span" : "a");
    if (stand instanceof HTMLAnchorElement) stand.href = href;
    stand.className = "external-image";
    stand.textContent = img.alt || href;
    img.replaceWith(stand);
  };
  root.addEventListener("error", onError, true); // error events do not bubble
  return () => root.removeEventListener("error", onError, true);
}
