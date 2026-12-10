import { confirm } from "@/lib/confirm";
import type { OfflineSession } from "./local/offline";

/** The warning for signing out (or switching server) while edits exist only on this phone. */
export function unsyncedMessage(n: number): string {
  const edits = `${n} ${n === 1 ? "edit hasn’t" : "edits haven’t"}`;
  return `${edits} reached the server yet. Signing out deletes this phone’s copy of your notes, ${n === 1 ? "that edit" : "those edits"} included. Connect to the internet and wait for them to sync to keep them.`;
}

/**
 * Asks before signing out. Without unsynced edits it is the usual question; with some it names
 * how many will be lost, so nobody wipes offline work by accident.
 */
export async function confirmSignOut(
  offline: OfflineSession | null,
  plain: { title: string; body: string; confirm: string },
): Promise<boolean> {
  const n = offline ? await offline.unsynced() : 0;
  if (!n) return confirm({ ...plain, danger: true });
  return confirm({ title: plain.title, body: unsyncedMessage(n), confirm: `${plain.confirm} and delete ${n === 1 ? "it" : "them"}`, danger: true });
}
