/*
 * Graph view settings and the pure graph work behind them live in @nexus/core/graph, shared with
 * the native app. This file adds the web's storage: settings per vault per device in localStorage.
 */
import { DEFAULT_SETTINGS, parseSettings, type GraphSettings } from "@nexus/core/graph";

export * from "@nexus/core/graph";

const storageKey = (vault: string | null) => `nexus:graph:${vault ?? "default"}`;

/** This device's settings for the vault; the defaults when storage is empty, blocked or corrupt. */
export function loadSettings(vault: string | null): GraphSettings {
  try {
    const raw = window.localStorage.getItem(storageKey(vault));
    return parseSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(vault: string | null, s: GraphSettings) {
  try {
    window.localStorage.setItem(storageKey(vault), JSON.stringify(s));
  } catch {
    // Private mode or a full quota: the settings last for this visit only.
  }
}
