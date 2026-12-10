import { createApi, type ApiConfig } from "@/api/client";
import { createSyncApi } from "@/api/sync";
import { Connectivity, type Network } from "./connectivity";
import type { Sql } from "./sql";
import { StatusStore } from "./status";
import { LocalStore } from "./store";
import { VaultSync, type DataChange } from "./sync";

/** One database file per server and user: another account on the same phone never reads it. */
export function databaseName(serverUrl: string, userId: string): string {
  let h = 5381;
  for (const ch of `${serverUrl}|${userId}`) h = ((h << 5) + h + ch.charCodeAt(0)) >>> 0;
  return `nexus-offline-${h.toString(16)}.db`;
}

export const DEFAULT_VAULT = "default";

export type OfflineDeps = {
  name: string;
  open: (name: string) => Promise<Sql>;
  api: Omit<ApiConfig, "vault">;
  network: Network;
  /** The device's copy of a vault changed: refetch what the screens show. `vault` is null for the default vault. */
  onData: (vault: string | null, change: DataChange) => void;
  /** An edit the outbox could not merge is waiting for the user. */
  onConflict: (vault: string | null, id: string) => void;
  onNotice: (message: string) => void;
};

/**
 * The offline layer of one signed-in user on one server: the SQLite store, connectivity, the
 * status the indicators show, and the open vault's VaultSync. Created by DataProvider; closed on
 * sign-out (wipeOffline deletes the file) or when the account or server changes.
 */
export class OfflineSession {
  readonly status = new StatusStore();
  readonly net: Connectivity;
  readonly store: Promise<LocalStore>;
  private current: VaultSync | null = null;
  private conflictListeners = new Set<(id: string) => void>();

  constructor(private deps: OfflineDeps) {
    const probeApi = createApi({ ...deps.api, vault: () => null });
    this.net = new Connectivity(deps.network, () => probeApi.vault());
    this.store = deps.open(deps.name).then((sql) => LocalStore.open(sql));
    register(deps.name, this);
  }

  /** The VaultSync of the open vault (null: the default vault). Switching vaults closes the old one. */
  vault(vault: string | null): VaultSync {
    const key = vault ?? DEFAULT_VAULT;
    if (this.current?.vault === key) return this.current;
    this.current?.dispose();
    // Requests of this vault always name it, even if the app switches vaults mid-replay.
    const api = createApi({ ...this.deps.api, vault: () => vault });
    this.current = new VaultSync({
      store: this.store,
      api,
      sync: createSyncApi(api),
      vault: key,
      net: this.net,
      status: this.status,
      onData: (c) => this.deps.onData(vault, c),
      onConflict: (id) => {
        this.deps.onConflict(vault, id);
        this.conflictListeners.forEach((l) => l(id));
      },
      onNotice: this.deps.onNotice,
    });
    return this.current;
  }

  /**
   * Edits only this phone has (queued, or held as conflicts), across every vault of this account.
   * The open vault's in-memory count wins when its last write has not reached the file yet.
   */
  async unsynced(): Promise<number> {
    const stored = await (await this.store).unsynced().catch(() => ({ queued: 0, conflicts: 0 }));
    const s = this.status.get();
    return Math.max(stored.queued + stored.conflicts, s.queued + s.conflicts);
  }

  /** Held conflicts as they appear (the open note screen shows its own at once). */
  onConflict(fn: (id: string) => void) {
    this.conflictListeners.add(fn);
    return () => void this.conflictListeners.delete(fn);
  }

  private users = 0;
  private closing: ReturnType<typeof setTimeout> | null = null;

  /** A provider holds this session (mount). */
  retain() {
    this.users++;
    if (this.closing) clearTimeout(this.closing);
    this.closing = null;
  }

  /** A provider let go of it (unmount); closed once nobody took it back in the same tick. */
  release() {
    this.users = Math.max(0, this.users - 1);
    if (this.users === 0) this.closing = setTimeout(() => void this.close(), 0);
  }

  async close() {
    this.current?.dispose();
    this.current = null;
    this.net.dispose();
    unregister(this.deps.name, this);
    await (await this.store.catch(() => null))?.close().catch(() => undefined);
  }
}

const open = new Map<string, OfflineSession>();
function register(name: string, s: OfflineSession) {
  open.set(name, s);
}
function unregister(name: string, s: OfflineSession) {
  if (open.get(name) === s) open.delete(name);
}

/** Sign-out: close this user's store and delete its file, outbox included. */
export async function wipeOffline(serverUrl: string, userId: string, remove: (name: string) => Promise<void>) {
  const name = databaseName(serverUrl, userId);
  await open.get(name)?.close();
  await remove(name);
}
