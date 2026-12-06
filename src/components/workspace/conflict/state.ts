import { useSyncExternalStore } from "react";

/*
 * Notes whose save answered 409 and could not be merged automatically: the other version, a way
 * to read this device's text, and how to settle it. The workspace store registers and clears
 * entries; the banner above the editor, the toast and the compare dialog read them here.
 */

export type ConflictChoice = { keep: "mine" } | { keep: "theirs" } | { keep: "combined"; content: string };

export type ConflictEntry = {
  id: string;
  name: string;
  theirs: { content: string; updatedAt: string };
  /** This device's text right now (it can still change while the choice waits). */
  mine: () => string;
  resolve: (choice: ConflictChoice) => void;
};

let entries: ReadonlyMap<string, ConflictEntry> = new Map();
let open: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function setConflict(e: ConflictEntry) {
  const next = new Map(entries);
  next.set(e.id, e);
  entries = next;
  emit();
}

export function clearConflict(id: string) {
  if (!entries.has(id) && open !== id) return;
  const next = new Map(entries);
  next.delete(id);
  entries = next;
  if (open === id) open = null;
  emit();
}

export function openConflict(id: string) {
  if (!entries.has(id)) return;
  open = id;
  emit();
}

export function closeConflict() {
  open = null;
  emit();
}

export const useConflict = (id: string | undefined) =>
  useSyncExternalStore(subscribe, () => (id ? (entries.get(id) ?? null) : null), () => null);

export const useOpenConflict = () =>
  useSyncExternalStore(subscribe, () => (open ? (entries.get(open) ?? null) : null), () => null);
