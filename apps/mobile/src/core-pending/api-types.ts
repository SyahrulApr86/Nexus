// PENDING @nexus/core/api-types: copied from the type block of src/components/workspace/api.ts
// (develop e5b03ba). Replace with `import type { ... } from "@nexus/core/api-types"` once
// feat/monorepo is merged.

export type TreeNote = { id: string; path: string; name: string; updatedAt: string };
export type Tree = { notes: TreeNote[]; folders: string[] };
export type NoteRef = { id: string; path: string; name: string };
export type Backlink = NoteRef & { context: string | null };
export type Mention = NoteRef & { context: string };
export type FullNote = NoteRef & {
  content: string;
  frontmatter: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  backlinks: Backlink[];
};
/** Mirrors SearchHit in src/lib/search.ts: snippets carry << >> around each match. */
export type SearchHit = NoteRef & { snippet: string; snippets: string[]; matchCount: number; updatedAt: string };
export type SearchSort = "relevance" | "modified" | "created" | "name";
/** Mirrors SearchResult in src/lib/search.ts (GET /api/search). */
export type SearchResult = {
  hits: SearchHit[];
  hasMore: boolean;
  suggestion: string | null;
  fuzzy: boolean;
  terms: string[];
};
export type SearchOptions = { sort?: SearchSort; offset?: number; limit?: number };
export type TagCount = { tag: string; count: number };
export type VaultSummary = { id: string; name: string; createdAt: string; isDefault: boolean; notes: number };
/** A 409 from a save: the note as the server has it now. */
export type ConflictNote = { id: string; content: string; updatedAt: string };
/** One change on GET /api/vault/events: mirrors VaultChange in src/lib/live/change.ts. */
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

/** Request header naming the vault an API call acts on (VAULT_HEADER in src/lib/session.ts). */
export const VAULT_HEADER = "x-nexus-vault";
