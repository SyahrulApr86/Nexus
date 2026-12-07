import { ApiError } from "@/api/client";
import type { NoteConflict } from "@/api/types";
import { merge3 } from "@nexus/core/merge3";

export type Base = { content: string; updatedAt: string };
export type SaveResult =
  | { status: "saved"; content: string; updatedAt: string }
  | { status: "merged"; content: string; updatedAt: string }
  | { status: "conflict"; theirs: Base }
  /** Kept on this device (offline, or behind earlier queued edits); the outbox sends it later. */
  | { status: "queued"; content: string; updatedAt: string };

type SaveFn = (id: string, content: string, baseUpdatedAt?: string) => Promise<{ updatedAt: string }>;

/**
 * The web workspace's save semantics: send the text with the version it was based on; a 409
 * carries the server's note, and edits on different lines are merged (merge3) and saved against
 * that version. Same-line edits come back as a conflict for the compare sheet to settle.
 */
export async function saveWithMerge(save: SaveFn, id: string, mine: string, base: Base): Promise<SaveResult> {
  try {
    const r = await save(id, mine, base.updatedAt);
    return { status: "saved", content: mine, updatedAt: r.updatedAt };
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 409) throw err;
    const note = (err.data as Partial<NoteConflict> | undefined)?.note;
    if (!note) throw err;
    const theirs = { content: note.content, updatedAt: note.updatedAt };
    const merged = merge3(base.content, mine, theirs.content);
    if (merged === null) return { status: "conflict", theirs };
    if (merged === theirs.content) return { status: "merged", content: merged, updatedAt: theirs.updatedAt };
    // A second writer can land again in between; that comes back as a conflict next time.
    const r = await save(id, merged, theirs.updatedAt);
    return { status: "merged", content: merged, updatedAt: r.updatedAt };
  }
}
