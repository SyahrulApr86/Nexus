import { useSyncExternalStore } from "react";
import { prefs } from "./prefs";

/**
 * Recently opened notes, newest first, per user and vault on this device: the phone's take on the
 * web's tab groups. The quick switcher lists them when nothing is typed.
 */
export const MAX_RECENTS = 30;

let scope: string | null = null;
let list: string[] = [];
const listeners = new Set<() => void>();
const keyOf = (s: string) => `nexus.recents.${s}`;

function load(s: string): string[] {
  try {
    const v: unknown = JSON.parse(prefs.get(keyOf(s)) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, MAX_RECENTS) : [];
  } catch {
    return [];
  }
}

/** Puts `id` first, without duplicates, capped. Pure: the store and the tests share it. */
export function pushRecent(ids: readonly string[], id: string, max = MAX_RECENTS): string[] {
  return [id, ...ids.filter((x) => x !== id)].slice(0, max);
}

export const recents = {
  /** Switches to a user's vault (null when signed out). */
  bind(userId: string | null, vault: string | null) {
    const next = userId ? `${userId}.${vault ?? "default"}` : null;
    if (next === scope) return;
    scope = next;
    list = next ? load(next) : [];
    listeners.forEach((l) => l());
  },
  get: () => list,
  record(id: string) {
    if (!scope || list[0] === id) return;
    list = pushRecent(list, id);
    prefs.set(keyOf(scope), JSON.stringify(list));
    listeners.forEach((l) => l());
  },
  forget(id: string) {
    if (!scope || !list.includes(id)) return;
    list = list.filter((x) => x !== id);
    prefs.set(keyOf(scope), JSON.stringify(list));
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export const useRecents = () => useSyncExternalStore(recents.subscribe, recents.get, recents.get);
