import type { Api } from "./client";

export type TaggedNote = { id: string; path: string; name: string };

/** GET /api/tags?tag=: notes carrying a tag, nested tags included (#project lists #project/alpha too). */
export const tagsApi = (api: Api) => ({
  notes: (tag: string) => api.request<TaggedNote[]>(`/api/tags?tag=${encodeURIComponent(tag)}`),
});
