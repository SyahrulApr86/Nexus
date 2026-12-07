import { NOTES_BATCH_MAX, type NotesBatchResult, type SyncNote } from "@nexus/core/api-types";
import { ApiError, type Api } from "./client";

export { NOTES_BATCH_MAX };
export type { SyncNote };

/**
 * Reads notes with content for the offline store: POST /api/notes/batch, up to NOTES_BATCH_MAX
 * per request. A server without that endpoint (older than the app) answers 404 or 405; then the
 * notes are read one by one with GET /api/notes/:id instead.
 */
export function createSyncApi(api: Api) {
  let batchMissing = false;
  return {
    async notes(ids: string[]): Promise<SyncNote[]> {
      if (!ids.length) return [];
      if (!batchMissing) {
        try {
          return (await api.request<NotesBatchResult>("/api/notes/batch", { method: "POST", body: { ids } })).notes;
        } catch (e) {
          if (!(e instanceof ApiError && (e.status === 404 || e.status === 405))) throw e;
          batchMissing = true;
        }
      }
      const out: SyncNote[] = [];
      for (const id of ids) {
        try {
          const { backlinks: _b, ...n } = await api.get(id);
          void _b;
          out.push(n);
        } catch (e) {
          // Deleted meanwhile: the next tree read drops it.
          if (!(e instanceof ApiError && e.status === 404)) throw e;
        }
      }
      return out;
    },
  };
}

export type SyncApi = ReturnType<typeof createSyncApi>;
