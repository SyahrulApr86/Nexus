import type { VaultChange } from "@/core-pending/api-types";

export type LivePlan = { tree: boolean; notes: string[]; removed: string[] };

/**
 * What a batch of vault changes means for the phone's caches: refetch the tree, refetch these
 * notes, drop these notes. Attachments and bookmarks have no screen yet (parity matrix).
 */
export function planChanges(changes: VaultChange[]): LivePlan {
  let tree = false;
  const notes = new Set<string>();
  const removed = new Set<string>();
  for (const ch of changes) {
    if (ch.entity === "folder") tree = true;
    if (ch.entity !== "note") continue;
    if (ch.op === "delete") {
      tree = true;
      removed.add(ch.id);
      notes.delete(ch.id);
      continue;
    }
    if (ch.op !== "update") tree = true;
    if (ch.op !== "insert") notes.add(ch.id);
  }
  return { tree, notes: [...notes], removed: [...removed] };
}
