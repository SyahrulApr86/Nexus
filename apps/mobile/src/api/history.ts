import type { Api } from "./client";

/** Version history (apps/web/src/app/api/notes/[id]/history/**), as the web history dialog uses it. */
export type RevisionReason = "autosave" | "rename" | "restore" | "import";
export type RevisionSummary = { id: string; createdAt: string; reason: RevisionReason; size: number; preview: string };
export type Revision = { id: string; createdAt: string; reason: RevisionReason; content: string };

const base = (noteId: string) => `/api/notes/${encodeURIComponent(noteId)}/history`;

export function historyApi(api: Api) {
  return {
    list: (noteId: string) => api.request<RevisionSummary[]>(base(noteId)),
    get: (noteId: string, revisionId: string) => api.request<Revision>(`${base(noteId)}/${encodeURIComponent(revisionId)}`),
    /**
     * Put the revision back, whole or only `hunks` (numbered as hunksOf(revision, current) numbers
     * them, against the note as of `baseUpdatedAt`). The replaced text is kept as a revision.
     */
    restore: (noteId: string, revisionId: string, opts: { baseUpdatedAt: string; hunks?: number[] }) =>
      api.request<{ id: string; updatedAt: string }>(`${base(noteId)}/${encodeURIComponent(revisionId)}/restore`, {
        method: "POST",
        body: opts,
      }),
  };
}
