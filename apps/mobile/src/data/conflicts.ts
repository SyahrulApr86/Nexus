import { useSyncExternalStore } from "react";

/**
 * Notes whose save hit a same-line conflict, waiting for the user in the compare sheet. The note
 * screen registers an entry with the way to settle it; the sheet (app/conflict/[id].tsx) reads it.
 * The same shape as the web app's conflict/state.ts, so the flows stay alike.
 */
export type ConflictChoice = { keep: "mine" } | { keep: "theirs" } | { keep: "combined"; content: string };
export type ConflictEntry = {
  id: string;
  name: string;
  theirs: { content: string; updatedAt: string };
  mine: () => string;
  resolve: (choice: ConflictChoice) => void;
};

let entries: ReadonlyMap<string, ConflictEntry> = new Map();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function setConflict(e: ConflictEntry) {
  entries = new Map(entries).set(e.id, e);
  emit();
}
export function clearConflict(id: string) {
  if (!entries.has(id)) return;
  const next = new Map(entries);
  next.delete(id);
  entries = next;
  emit();
}
export const getConflict = (id: string) => entries.get(id) ?? null;
export const useConflict = (id: string | undefined) =>
  useSyncExternalStore(subscribe, () => (id ? (entries.get(id) ?? null) : null), () => null);
