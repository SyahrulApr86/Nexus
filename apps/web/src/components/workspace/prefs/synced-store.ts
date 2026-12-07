"use client";

/**
 * A preference section that follows the user across devices (see @nexus/core/preferences).
 * Each store keeps its last value in localStorage, so the workspace reads it synchronously at
 * start and offline, and the sync (prefs-sync.tsx) reconciles it with the server:
 *
 * - `set` is a local change: saved, announced, and handed to the pusher for the server.
 * - `applyRemote` is the server's value: saved and announced, never pushed back.
 * - Another tab on this device changing the same key is followed through the storage event.
 */

import { useSyncExternalStore } from "react";
import type { PreferenceSection } from "@nexus/core/preferences";

export type SyncedStore<T> = {
  section: PreferenceSection;
  read: () => T;
  set: (patch: Partial<T> | ((p: T) => Partial<T>)) => void;
  subscribe: (fn: () => void) => () => void;
  defaults: T;
  applyRemote: (value: T) => void;
  /** This device has a saved value (used once, to upload it when the server has none yet). */
  hasLocal: () => boolean;
};

type Pusher = (section: PreferenceSection, value: unknown) => void;
let pusher: Pusher | null = null;

/** Set by the sync while the workspace is open; local changes before then stay local until it starts. */
export function setPreferencePusher(fn: Pusher | null) {
  pusher = fn;
}

export function createSyncedStore<T>(opts: {
  section: PreferenceSection;
  key: string;
  parse: (raw: unknown) => T;
  defaults: T;
  /** Two values are the same preference (skips redundant writes and notifications). */
  equal?: (a: T, b: T) => boolean;
}): SyncedStore<T> {
  const { section, key, parse, defaults } = opts;
  const equal = opts.equal ?? ((a: T, b: T) => JSON.stringify(a) === JSON.stringify(b));
  let current: T | null = null;
  const listeners = new Set<() => void>();

  const load = (): T => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? parse(JSON.parse(raw)) : defaults;
    } catch {
      return defaults;
    }
  };

  const read = (): T => {
    if (typeof window === "undefined") return defaults;
    current ??= load();
    return current;
  };

  const write = (next: T): boolean => {
    if (equal(read(), next)) return false;
    current = next;
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {}
    listeners.forEach((fn) => fn());
    return true;
  };

  const subscribe = (fn: () => void) => {
    listeners.add(fn);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== key) return;
      current = load();
      fn();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(fn);
      window.removeEventListener("storage", onStorage);
    };
  };

  return {
    section,
    read,
    set: (patch) => {
      const prev = read();
      const next = parse({ ...prev, ...(typeof patch === "function" ? patch(prev) : patch) });
      if (write(next)) pusher?.(section, next);
    },
    subscribe,
    defaults,
    applyRemote: (value) => void write(value),
    hasLocal: () => {
      try {
        return localStorage.getItem(key) !== null;
      } catch {
        return false;
      }
    },
  };
}

/** The store's value in a component, following every change. */
export function useSyncedStore<T>(store: SyncedStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.read, () => store.defaults);
}
