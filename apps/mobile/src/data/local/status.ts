import { useSyncExternalStore } from "react";

/** What the offline indicators show. */
export type SyncStatus = {
  /** The server can be reached, as far as the device can tell. */
  online: boolean;
  /** Edits waiting in the outbox of the open vault. */
  queued: number;
  /** The outbox is being sent, or the device's copy is being brought up to date. */
  syncing: boolean;
  /** Edits from this device the server held as conflicts, waiting for the user. */
  conflicts: number;
  /** When the device's copy of the open vault last matched the server (epoch ms), or null. */
  lastSync: number | null;
};

export const INITIAL_STATUS: SyncStatus = { online: true, queued: 0, syncing: false, conflicts: 0, lastSync: null };

/** A tiny external store, so React reads the status with useSyncExternalStore. */
export class StatusStore {
  private value: SyncStatus = INITIAL_STATUS;
  private listeners = new Set<() => void>();

  get = () => this.value;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  set(patch: Partial<SyncStatus>) {
    const next = { ...this.value, ...patch };
    if ((Object.keys(next) as (keyof SyncStatus)[]).every((k) => next[k] === this.value[k])) return;
    this.value = next;
    this.listeners.forEach((l) => l());
  }
}

/** Fallback for the web target and for screens rendered without the offline layer. */
const idle = new StatusStore();

export function useSyncStatusFrom(store: StatusStore | null): SyncStatus {
  const s = store ?? idle;
  return useSyncExternalStore(s.subscribe, s.get, s.get);
}
