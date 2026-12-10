import type { Api } from "./client";

/** A note that names this one in plain text without linking it, with the line that does. */
export type Mention = { id: string; path: string; name: string; context: string };

/** Unlinked mentions (apps/web/src/app/api/notes/[id]/mentions), the web backlinks panel's calls. */
export function linksApi(api: Api) {
  return {
    mentions: (id: string) => api.request<Mention[]>(`/api/notes/${encodeURIComponent(id)}/mentions`),
    /** Turns the mention in `sourceId` into a [[link]] to note `id`, on the server. */
    linkMention: (id: string, sourceId: string) =>
      api.request<unknown>(`/api/notes/${encodeURIComponent(id)}/mentions`, { method: "POST", body: { sourceId } }),
  };
}
