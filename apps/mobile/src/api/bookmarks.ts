import type { Api } from "./client";

/** Bookmarked notes in the user's order (apps/web/src/app/api/bookmarks). */
export type Bookmark = { noteId: string; path: string; name: string; position: number };

export function bookmarksApi(api: Api) {
  return {
    list: () => api.request<Bookmark[]>("/api/bookmarks"),
    /** Idempotent: an existing bookmark is returned as is. */
    add: (noteId: string) => api.request<Bookmark>("/api/bookmarks", { method: "POST", body: { noteId } }),
    remove: (noteId: string) => api.request<unknown>(`/api/bookmarks?noteId=${encodeURIComponent(noteId)}`, { method: "DELETE" }),
    reorder: (order: string[]) => api.request<Bookmark[]>("/api/bookmarks", { method: "PATCH", body: { order } }),
  };
}
