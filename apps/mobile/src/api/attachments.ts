import type { Api } from "./client";

/** One stored attachment, as GET /api/attachments lists it. */
export type AttachmentInfo = { id: string; path: string; mime: string; size: number; sha256?: string; createdAt?: string };

/** A file on the phone to upload: a picker's local URI with its name and type. */
export type LocalFile = { uri: string; name: string; mime: string };

/** The vault's attachments (apps/web/src/app/api/attachments), the same calls as the web attachments-ui. */
export function attachmentsApi(api: Api) {
  const page = (after?: string | null) =>
    api.request<{ items: AttachmentInfo[]; next: string | null }>(`/api/attachments${after ? `?after=${encodeURIComponent(after)}` : ""}`);
  return {
    page,
    /** Every attachment, following `next` until the list ends. */
    async all(): Promise<AttachmentInfo[]> {
      const out: AttachmentInfo[] = [];
      let after: string | null = null;
      for (let i = 0; i < 1000; i++) {
        const p: { items: AttachmentInfo[]; next: string | null } = await page(after);
        out.push(...p.items);
        if (!p.next || p.next === after) break;
        after = p.next;
      }
      return out;
    },
    /** Multipart upload; React Native's FormData takes a { uri, name, type } file part. */
    upload: (file: LocalFile, folder: string) => {
      const fd = new FormData();
      fd.append("file", { uri: file.uri, name: file.name, type: file.mime } as unknown as Blob);
      if (folder) fd.append("folder", folder);
      return api.request<AttachmentInfo>("/api/attachments", { method: "POST", body: fd });
    },
    remove: (path: string) => api.request<{ ok: true }>(`/api/attachments?path=${encodeURIComponent(path)}`, { method: "DELETE" }),
    /** Rename or move (the new path names both); the server rewrites every link to the file. */
    rename: (path: string, newPath: string) =>
      api.request<{ path: string; updatedLinks: number }>("/api/attachments", { method: "PATCH", body: { path, newPath } }),
    /** The file's bytes, for an image view: the URL plus the session headers it needs. */
    source: (path: string) => api.endpoint(`/api/attachments/file?path=${encodeURIComponent(path)}`),
  };
}
