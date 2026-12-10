import { ApiError, type Api } from "./client";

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
    /**
     * Multipart upload of a file on the phone. The global fetch is expo/fetch, whose FormData
     * takes Blobs only; React Native's XMLHttpRequest streams a { uri, name, type } part from
     * disk, so the upload goes through it, with the same session and vault headers.
     */
    upload: async (file: LocalFile, folder: string) => {
      const { uri, headers } = await api.endpoint("/api/attachments");
      const fd = new FormData();
      fd.append("file", { uri: file.uri, name: file.name, type: file.mime } as unknown as Blob);
      if (folder) fd.append("folder", folder);
      return xhrUpload<AttachmentInfo>(uri, headers, fd);
    },
    /**
     * Downloads an image from a web link into the vault, server side (POST /api/attachments/import-url):
     * the server checks the address and keeps images only, as for a pasted link on the web.
     */
    importUrl: (url: string, folder: string) =>
      api.request<AttachmentInfo>("/api/attachments/import-url", { method: "POST", body: folder ? { url, folder } : { url } }),
    remove: (path: string) => api.request<{ ok: true }>(`/api/attachments?path=${encodeURIComponent(path)}`, { method: "DELETE" }),
    /** Rename or move (the new path names both); the server rewrites every link to the file. */
    rename: (path: string, newPath: string) =>
      api.request<{ path: string; updatedLinks: number }>("/api/attachments", { method: "PATCH", body: { path, newPath } }),
    /** The file's bytes, for an image view: the URL plus the session headers it needs. */
    source: (path: string) => api.endpoint(`/api/attachments/file?path=${encodeURIComponent(path)}`),
  };
}

function xhrUpload<T>(url: string, headers: Record<string, string>, body: FormData): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    for (const [k, v] of Object.entries({ Accept: "application/json", ...headers })) xhr.setRequestHeader(k, v);
    // The Cookie header above is the session; the platform cookie jar must not add another.
    xhr.withCredentials = false;
    xhr.onerror = () => reject(new ApiError("You appear to be offline. Check your connection and try again.", 0));
    xhr.onload = () => {
      let data: unknown = {};
      try {
        data = JSON.parse(xhr.responseText || "{}");
      } catch {
        // A non-JSON answer (a proxy error page) falls through to the status message.
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data as T);
      if (xhr.status === 401) return reject(new ApiError("Your session ended. Sign in again.", 401));
      const error = (data as { error?: unknown }).error;
      const message =
        typeof error === "string"
          ? error
          : xhr.status === 413
            ? "That is too large to upload."
            : xhr.status >= 500
              ? "Nexus couldn’t finish that. Try again in a moment."
              : "That didn’t work. Try again.";
      reject(new ApiError(message, xhr.status, data));
    };
    xhr.send(body);
  });
}
