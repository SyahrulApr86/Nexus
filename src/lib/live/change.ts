/*
 * Live vault changes: the shape shared by the server hub (./hub.ts), the event stream
 * (GET /api/vault/events) and the workspace (components/workspace/live/live-sync.tsx).
 * Plain data and pure functions only, so both sides import it.
 */

export type ChangeEntity = "note" | "folder" | "attachment" | "bookmark";
/** update: note content or properties. move: path (or note name) changed, `from` is the old path. */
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

const ENTITIES = new Set<string>(["note", "folder", "attachment", "bookmark"]);
const OPS = new Set<string>(["insert", "update", "move", "delete"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A NOTIFY payload from drizzle/0011_live_vault_change.sql, or null when it is not one. */
export function parseChange(payload: string): VaultChange | null {
  let raw: unknown;
  try {
    raw = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.v !== "string" || !UUID.test(r.v)) return null;
  if (typeof r.e !== "string" || !ENTITIES.has(r.e)) return null;
  if (typeof r.o !== "string" || !OPS.has(r.o)) return null;
  if (typeof r.id !== "string" || !UUID.test(r.id)) return null;
  const c: VaultChange = { vaultId: r.v, entity: r.e as ChangeEntity, op: r.o as ChangeOp, id: r.id };
  if (typeof r.p === "string") c.path = r.p;
  if (typeof r.f === "string") c.from = r.f;
  if (typeof r.u === "number" && Number.isFinite(r.u)) c.updatedAt = r.u;
  return c;
}

/** What the workspace should refresh for a set of changes. */
export type RefreshPlan = {
  /** File tree, folders, attachments list, bookmarks. */
  tree: boolean;
  /** Links, tags, search results, backlinks (the store's refresh signals). */
  signals: boolean;
  /** Cached notes to re-fetch; "all" re-fetches every cached note. */
  notes: string[] | "all";
};

/** Everything, for a resync (reconnect, overflow, back from hidden or offline). */
export const FULL_REFRESH: RefreshPlan = { tree: true, signals: true, notes: "all" };

/** Past this many changed notes, re-fetching every cached note is simpler than picking. */
const MANY_NOTES = 50;

/**
 * Turns a batch of changes into a refresh plan. `ownSave(id, updatedAt)` says whether this content
 * update is the echo of this tab's own save (same note, same updated_at, or a save still in
 * flight): it changes nothing on screen, so it is skipped.
 */
export function planRefresh(
  changes: readonly VaultChange[],
  ownSave: (id: string, updatedAt: number | undefined) => boolean,
): RefreshPlan | null {
  let tree = false;
  let signals = false;
  const notes = new Set<string>();
  for (const c of changes) {
    if (c.entity === "note") {
      if (c.op === "update" && ownSave(c.id, c.updatedAt)) continue;
      signals = true;
      // A content update keeps the tree as it is, except the "modified" order: refresh it anyway,
      // the request is batched with the rest.
      tree = true;
      if (c.op !== "insert") notes.add(c.id);
    } else {
      tree = true;
      // A moved or deleted attachment can change what notes embed; folders and bookmarks do not touch links.
      if (c.entity === "attachment" && c.op !== "insert") signals = true;
    }
  }
  if (!tree && !signals && !notes.size) return null;
  return { tree, signals, notes: notes.size > MANY_NOTES ? "all" : [...notes] };
}

/** Merges two plans (several batches arriving within the client's debounce window). */
export function mergePlans(a: RefreshPlan | null, b: RefreshPlan | null): RefreshPlan | null {
  if (!a) return b;
  if (!b) return a;
  const notes =
    a.notes === "all" || b.notes === "all" ? "all" : [...new Set([...a.notes, ...b.notes])];
  return {
    tree: a.tree || b.tree,
    signals: a.signals || b.signals,
    notes: notes !== "all" && notes.length > MANY_NOTES ? "all" : notes,
  };
}
