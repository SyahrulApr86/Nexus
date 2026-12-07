import "server-only";
import { getDb } from "@/db";
import { parseChange, type VaultChange } from "./change";

/*
 * Live vault changes, one process-wide hub.
 *
 * Triggers on note, folder, attachment and bookmark (drizzle/0011_live_vault_change.sql) NOTIFY
 * 'nexus_vault_change' with a small JSON payload on every commit, whatever made the change: the
 * web app, MCP, an import, another device, the collab service. This hub holds ONE LISTEN for the
 * whole process (postgres.js keeps it on a dedicated connection and re-listens with backoff after a
 * drop) and fans each change out in memory to the subscribers of that vault only.
 *
 * Changes are batched per vault for BATCH_MS, so a bulk import of a thousand notes reaches each
 * browser as a few messages, and past MAX_BATCH changes as a single "resync". After the LISTEN
 * connection comes back from a drop, notifications sent meanwhile are lost, so every subscriber is
 * told to resync.
 */

export const VAULT_CHANNEL = "nexus_vault_change";
/** Changes to one vault within this window go out together. */
export const BATCH_MS = 100;
/** More changes than this in one batch: the subscriber refreshes everything instead. */
export const MAX_BATCH = 200;
/** Open event streams one user may hold in one app process (tabs, devices). */
export const MAX_STREAMS_PER_USER = 12;

export type LiveMessage =
  | { type: "changes"; id: number; changes: VaultChange[] }
  | { type: "resync"; id: number; reason: "overflow" | "reconnect" };

type Subscriber = (msg: LiveMessage) => void;

type Hub = {
  subs: Map<string, Set<Subscriber>>;
  perUser: Map<string, number>;
  batches: Map<string, { changes: VaultChange[]; overflow: boolean; timer: ReturnType<typeof setTimeout> }>;
  seq: number;
  listening: Promise<void> | null;
  /** True once the first LISTEN succeeded: a later onlisten is a reconnect. */
  connected: boolean;
  retry: ReturnType<typeof setTimeout> | null;
};

// One hub per process; survives dev hot reloads like the database pool.
const g = globalThis as unknown as { nexusLiveHub?: Hub };
function hub(): Hub {
  return (g.nexusLiveHub ??= {
    subs: new Map(),
    perUser: new Map(),
    batches: new Map(),
    seq: 0,
    listening: null,
    connected: false,
    retry: null,
  });
}

const nextId = () => ++hub().seq;

function deliver(vaultId: string, msg: LiveMessage) {
  const set = hub().subs.get(vaultId);
  if (!set) return;
  for (const s of [...set]) {
    try {
      s(msg);
    } catch {
      // A broken subscriber (closed stream) is removed by its own cleanup; never stop the others.
    }
  }
}

function flushBatch(vaultId: string) {
  const h = hub();
  const b = h.batches.get(vaultId);
  if (!b) return;
  h.batches.delete(vaultId);
  deliver(
    vaultId,
    b.overflow ? { type: "resync", id: nextId(), reason: "overflow" } : { type: "changes", id: nextId(), changes: b.changes },
  );
}

/** Takes one NOTIFY payload. Exported for the tests; production input comes from the LISTEN. */
export function receive(payload: string) {
  const change = parseChange(payload);
  if (!change) return;
  const h = hub();
  // Nobody watches this vault in this process: nothing to batch.
  if (!h.subs.has(change.vaultId)) return;
  let b = h.batches.get(change.vaultId);
  if (!b) {
    b = { changes: [], overflow: false, timer: setTimeout(() => flushBatch(change.vaultId), BATCH_MS) };
    h.batches.set(change.vaultId, b);
  }
  if (b.overflow) return;
  // Only identical entries are merged: a move must keep its old path, and two content updates of
  // one note (this tab's save, then an agent's) differ by updated_at, which tells the echo apart.
  const dup = b.changes.some(
    (c) =>
      c.entity === change.entity && c.id === change.id && c.op === change.op && c.path === change.path && c.updatedAt === change.updatedAt,
  );
  if (dup) return;
  b.changes.push(change);
  if (b.changes.length > MAX_BATCH) {
    b.overflow = true;
    b.changes = [];
  }
}

function onListen() {
  const h = hub();
  if (h.connected) {
    // Back after a dropped connection: whatever was sent meanwhile is gone. Everyone refreshes.
    for (const vaultId of h.subs.keys()) deliver(vaultId, { type: "resync", id: nextId(), reason: "reconnect" });
  }
  h.connected = true;
}

function ensureListening() {
  const h = hub();
  if (h.listening || h.retry) return;
  h.listening = getDb()
    .$client.listen(VAULT_CHANNEL, receive, onListen)
    .then(() => undefined)
    .catch(() => {
      // The first LISTEN failed (database down at start-up). Try again; postgres.js handles later drops itself.
      h.listening = null;
      h.retry = setTimeout(() => {
        h.retry = null;
        // A subscriber that arrives after this will start it again.
        if (h.subs.size) ensureListening();
      }, 5_000);
      h.retry.unref?.();
    });
}

export class TooManyStreams extends Error {}

/**
 * Watch one vault. `send` gets every message for it until the returned function is called; the
 * caller must call it exactly once (stream closed or aborted). Throws TooManyStreams past the
 * per-user cap.
 */
export function subscribe(userId: string, vaultId: string, send: Subscriber): () => void {
  const h = hub();
  const count = h.perUser.get(userId) ?? 0;
  if (count >= MAX_STREAMS_PER_USER) throw new TooManyStreams();
  h.perUser.set(userId, count + 1);
  let set = h.subs.get(vaultId);
  if (!set) h.subs.set(vaultId, (set = new Set()));
  set.add(send);
  ensureListening();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const s = h.subs.get(vaultId);
    if (s) {
      s.delete(send);
      if (!s.size) {
        h.subs.delete(vaultId);
        const b = h.batches.get(vaultId);
        if (b) {
          clearTimeout(b.timer);
          h.batches.delete(vaultId);
        }
      }
    }
    const n = (h.perUser.get(userId) ?? 1) - 1;
    if (n > 0) h.perUser.set(userId, n);
    else h.perUser.delete(userId);
  };
}

/** For the tests and diagnostics: how many streams watch each vault, and how many each user holds. */
export function hubStats() {
  const h = hub();
  return {
    vaults: new Map([...h.subs].map(([k, v]) => [k, v.size])),
    users: new Map(h.perUser),
    pendingBatches: h.batches.size,
  };
}

/** Resolves once the LISTEN is in place (tests wait on it before writing). */
export async function ready() {
  ensureListening();
  await hub().listening;
}
