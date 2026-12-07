import type { VaultChange } from "@/api/types";

export type LivePlan = { tree: boolean; notes: string[]; removed: string[]; bookmarks: boolean; attachments: boolean };

/**
 * What a batch of vault changes means for the phone's caches: refetch the tree, refetch these
 * notes, drop these notes, refetch the bookmarks or the attachment list.
 */
export function planChanges(changes: VaultChange[]): LivePlan {
  let tree = false;
  const notes = new Set<string>();
  const removed = new Set<string>();
  let bookmarks = false;
  let attachments = false;
  for (const ch of changes) {
    if (ch.entity === "bookmark") bookmarks = true;
    if (ch.entity === "attachment") attachments = true;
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
  // A note deleted or renamed changes the bookmark list's names and entries too.
  if (removed.size) bookmarks = true;
  return { tree, notes: [...notes], removed: [...removed], bookmarks, attachments };
}
