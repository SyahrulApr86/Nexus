/**
 * Recent searches, per vault, newest first, at most HISTORY_MAX. Kept in localStorage on this
 * device only; storage that throws (private mode, blocked site data) reads as empty and drops writes.
 */

export const HISTORY_MAX = 10;

export type KV = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const keyOf = (vault: string | null) => `nexus-search-history@${vault ?? "default"}`;

function local(): KV | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readHistory(vault: string | null, kv: KV | null = local()): string[] {
  try {
    const raw = kv?.getItem(keyOf(vault));
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, HISTORY_MAX) : [];
  } catch {
    return [];
  }
}

function write(vault: string | null, list: string[], kv: KV | null) {
  try {
    if (!list.length) kv?.removeItem(keyOf(vault));
    else kv?.setItem(keyOf(vault), JSON.stringify(list));
  } catch {}
  return list;
}

/** Puts `query` first (a repeat moves up rather than appearing twice); returns the new list. */
export function pushHistory(vault: string | null, query: string, kv: KV | null = local()): string[] {
  const q = query.trim();
  const list = readHistory(vault, kv);
  if (!q) return list;
  return write(vault, [q, ...list.filter((x) => x !== q)].slice(0, HISTORY_MAX), kv);
}

export function removeHistory(vault: string | null, query: string, kv: KV | null = local()): string[] {
  return write(
    vault,
    readHistory(vault, kv).filter((x) => x !== query),
    kv,
  );
}

export function clearHistory(vault: string | null, kv: KV | null = local()): string[] {
  return write(vault, [], kv);
}
