import type { Api } from "./client";

/** Public read-only links to a note (apps/web/src/app/api/notes/[id]/share, /api/shares/[id]). */
export type ShareLink = { id: string; noteId: string; createdAt: string; expiresAt: string | null };

export function sharesApi(api: Api) {
  return {
    list: (noteId: string) => api.request<ShareLink[]>(`/api/notes/${encodeURIComponent(noteId)}/share`),
    /** The URL is in this answer only: the server keeps a hash of the token. */
    create: (noteId: string, expiresInDays: number | null) =>
      api.request<ShareLink & { url: string }>(`/api/notes/${encodeURIComponent(noteId)}/share`, {
        method: "POST",
        body: { expiresInDays },
      }),
    revoke: (id: string) => api.request<unknown>(`/api/shares/${encodeURIComponent(id)}`, { method: "DELETE" }),
  };
}
