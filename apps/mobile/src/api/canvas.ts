import type { AttachmentPage } from "@nexus/core/api-types";
import { CANVAS_IMAGE } from "@nexus/core/canvas";
import type { Api } from "@/api/client";

/** Images in the vault, for an image card or a group background (the web canvas's image picker). */
export async function listImages(api: Api, max = 2000) {
  const out: AttachmentPage["items"] = [];
  let after: string | null = null;
  do {
    const page: AttachmentPage = await api.request<AttachmentPage>(`/api/attachments${after ? `?after=${encodeURIComponent(after)}` : ""}`);
    for (const a of page.items) if (CANVAS_IMAGE.test(a.path) && (!a.mime || a.mime.startsWith("image/"))) out.push(a);
    after = page.next;
  } while (after && out.length < max);
  return out;
}

/** Where an attachment's bytes are served; the request needs the session cookie. */
export const attachmentUrl = (serverUrl: string, path: string) => `${serverUrl}/api/attachments/file?path=${encodeURIComponent(path)}`;
