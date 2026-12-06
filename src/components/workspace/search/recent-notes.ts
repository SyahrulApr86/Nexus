/**
 * Notes opened recently on this device, per vault, most recent first: the quick switcher ranks
 * them higher. localStorage failures read as an empty list.
 */

import { getActiveVault } from "../api";

const MAX = 20;
const keyOf = () => `nexus-recent-notes@${getActiveVault() ?? "default"}`;

export function readRecentNotes(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(keyOf()) ?? "[]");
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string").slice(0, MAX) : [];
  } catch {
    return [];
  }
}

export function recordRecentNote(id: string) {
  try {
    localStorage.setItem(keyOf(), JSON.stringify([id, ...readRecentNotes().filter((x) => x !== id)].slice(0, MAX)));
  } catch {}
}
