/**
 * API shapes the app uses. Everything the server and web share comes from @nexus/core; the few
 * below are not in core yet (they live in apps/web: VAULT_HEADER in src/lib/session.ts, VaultChange
 * in src/lib/live/change.ts, TagCount in src/lib/notes.ts) and are candidates to move there.
 */
export type {
  Backlink,
  CreatedNote,
  NoteConflict,
  NoteDetail,
  NoteListItem,
  NoteTree,
  SearchHit,
  SearchResult,
  SearchSort,
  VaultSummary,
} from "@nexus/core/api-types";
export { MARK_START, MARK_STOP } from "@nexus/core/api-types";

/** Request header naming the vault an API call acts on. */
export const VAULT_HEADER = "x-nexus-vault";

export type SearchOptions = { sort?: import("@nexus/core/api-types").SearchSort; offset?: number; limit?: number };
export type TagCount = { tag: string; count: number };

/** One change on GET /api/vault/events. */
export type ChangeEntity = "note" | "folder" | "attachment" | "bookmark";
export type ChangeOp = "insert" | "update" | "move" | "delete";
export type VaultChange = {
  vaultId: string;
  entity: ChangeEntity;
  op: ChangeOp;
  id: string;
  path?: string;
  from?: string;
  /** Notes: updated_at in epoch milliseconds. */
  updatedAt?: number;
};
