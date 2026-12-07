import { useSyncExternalStore } from "react";
import { prefs } from "@/lib/prefs";

/**
 * The active vault per signed-in user on this device (the web app keeps the same thing in
 * localStorage, src/components/workspace/api.ts). null means the user's default vault: the
 * server picks it when the X-Nexus-Vault header is absent.
 */
let current: string | null = null;
let owner: string | null = null;
const listeners = new Set<() => void>();
const keyOf = (userId: string) => `nexus.vault.${userId}`;

export const vaultStore = {
  /**
   * Loads the user's last vault. Called while DataProvider renders, above every reader, so it
   * does not notify: readers render after it and read the new value anyway.
   */
  bind(userId: string | null) {
    if (owner === userId) return;
    owner = userId;
    current = userId ? prefs.get(keyOf(userId)) : null;
  },
  get: () => current,
  set(id: string | null) {
    current = id;
    if (owner) prefs.set(keyOf(owner), id);
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export const useActiveVault = () => useSyncExternalStore(vaultStore.subscribe, vaultStore.get, vaultStore.get);
