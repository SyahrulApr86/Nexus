import { useSyncExternalStore } from "react";
import { prefs } from "./prefs";

/** The file list's order, as the web explorer's sort menu offers it; remembered on this device. */
export type SortOrder = "name-asc" | "name-desc" | "modified-desc" | "modified-asc";

export const SORT_ORDERS: { id: SortOrder; title: string }[] = [
  { id: "name-asc", title: "File name (A to Z)" },
  { id: "name-desc", title: "File name (Z to A)" },
  { id: "modified-desc", title: "Modified time (new to old)" },
  { id: "modified-asc", title: "Modified time (old to new)" },
];

const KEY = "nexus.explorer-sort";
const isSort = (v: unknown): v is SortOrder => SORT_ORDERS.some((s) => s.id === v);

let current: SortOrder | null = null;
const listeners = new Set<() => void>();

export function readSortOrder(): SortOrder {
  if (current) return current;
  const raw = prefs.get(KEY);
  current = isSort(raw) ? raw : "name-asc";
  return current;
}

export function setSortOrder(sort: SortOrder) {
  current = sort;
  prefs.set(KEY, sort);
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useSortOrder(): SortOrder {
  return useSyncExternalStore(subscribe, readSortOrder, readSortOrder);
}
