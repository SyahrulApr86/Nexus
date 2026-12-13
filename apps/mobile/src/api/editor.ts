import { fetch as streamingFetch } from "expo/fetch";
import { remoteImageUrl } from "@nexus/editor/markdown/remote-images";
import { VAULT_HEADER } from "@/api/types";
import type { EditorAttachment, QueryReply } from "@/editor/bridge";
import { MAX_INLINE_ATTACHMENT_BYTES } from "@/editor/bridge";
import { bytesToBase64 } from "@/lib/base64";

/**
 * Requests the note editor needs from the native side. The editor runs in a WebView, which cannot
 * send the session cookie (it lives in SecureStore), so query results, the attachment list and
 * attachment bytes are fetched here and handed over the bridge.
 */
export type EditorApiConfig = {
  baseUrl: string;
  cookie: () => Promise<string>;
  vault: () => string | null;
};

async function headers(config: EditorApiConfig, json = false) {
  const h: Record<string, string> = { Accept: json ? "application/json" : "*/*" };
  const cookie = await config.cookie();
  if (cookie) h.Cookie = cookie;
  const vault = config.vault();
  if (vault) h[VAULT_HEADER] = vault;
  return h;
}

/** POST /api/query, answered as status and body; status 0 when there is no connection. */
export async function postQuery(config: EditorApiConfig, body: { source: string; since?: string }): Promise<QueryReply> {
  try {
    const h = await headers(config, true);
    const res = await fetch(`${config.baseUrl}/api/query`, {
      method: "POST",
      headers: { ...h, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      credentials: h.Cookie ? "omit" : "same-origin",
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  } catch {
    return { status: 0, data: null };
  }
}

type AttachmentPage = { items: (EditorAttachment & { id?: string })[]; next: string | null };

/** Every attachment of the vault (paged by the server), for resolving embeds in the editor. */
export async function listAttachments(config: EditorApiConfig): Promise<EditorAttachment[]> {
  const out: EditorAttachment[] = [];
  let after: string | null = null;
  for (let i = 0; i < 200; i++) {
    const h = await headers(config, true);
    const res = await fetch(`${config.baseUrl}/api/attachments${after ? `?after=${encodeURIComponent(after)}` : ""}`, {
      headers: h,
      credentials: h.Cookie ? "omit" : "same-origin",
    });
    if (!res.ok) throw new Error(`attachments ${res.status}`);
    const page = (await res.json()) as AttachmentPage;
    for (const a of page.items ?? []) out.push({ path: a.path, mime: a.mime, sha256: a.sha256 });
    if (!page.next || page.next === after) break;
    after = page.next;
  }
  return out;
}

/** An attachment as a data: URL for the editor, or null when it is missing, too large or unreachable. */
export function attachmentData(config: EditorApiConfig, path: string, sha256?: string): Promise<string | null> {
  const v = sha256 ? `&v=${sha256.slice(0, 16)}` : "";
  return fileData(config, `/api/attachments/file?path=${encodeURIComponent(path)}${v}`);
}

/** An image from another site as a data: URL, downloaded by the server; null when it cannot be shown. */
export function remoteImageData(config: EditorApiConfig, href: string): Promise<string | null> {
  return fileData(config, remoteImageUrl(href));
}

async function fileData(config: EditorApiConfig, path: string): Promise<string | null> {
  try {
    const res = await streamingFetch(`${config.baseUrl}${path}`, { headers: await headers(config) });
    if (!res.ok) return null;
    const size = Number(res.headers.get("content-length") ?? "0");
    if (size > MAX_INLINE_ATTACHMENT_BYTES) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > MAX_INLINE_ATTACHMENT_BYTES) return null;
    const mime = (res.headers.get("content-type") ?? "application/octet-stream").split(";")[0].trim();
    return `data:${mime};base64,${bytesToBase64(bytes)}`;
  } catch {
    return null;
  }
}
