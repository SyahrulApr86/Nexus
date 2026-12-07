import { basename, normalizePath } from "@nexus/core/markdown";
import {
  dropId,
  enqueue,
  isTempId,
  movePath,
  queuedText,
  remapId,
  touches,
  within,
  type NewOp,
  type OutboxOp,
  type SaveOp,
  type FolderOp,
} from "@nexus/core/offline/outbox";
import { planFolderDelete, planFolderRename } from "@nexus/core/offline/folders";
import { replay, statusOf, type ReplayResult, type SaveOutcome } from "@nexus/core/offline/replay";
import { merge3 } from "@nexus/core/merge3";
import type { NoteConflict } from "@nexus/core/api-types";
import { ApiError, type Api } from "@/api/client";
import { NOTES_BATCH_MAX, type SyncApi } from "@/api/sync";
import type { Connectivity } from "./connectivity";
import type { StatusStore } from "./status";
import { serial } from "./sql";
import type { LocalStore } from "./store";

export type Base = { content: string; updatedAt: string };

/** An edit from this device that the server held as a conflict while syncing, waiting for the user. */
export type HeldConflict = { mine: string; theirs: Base; at: number };

/** What changed in the device's copy, so the screens' caches refetch it. */
export type DataChange = { tree?: boolean; notes?: string[]; removed?: string[] };

export type VaultSyncDeps = {
  store: Promise<LocalStore>;
  api: Api;
  sync: SyncApi;
  /** The vault's key in the store: its id, or "default" for the user's default vault. */
  vault: string;
  net: Connectivity;
  status: StatusStore;
  onData: (c: DataChange) => void;
  onConflict?: (id: string) => void;
  onNotice?: (message: string) => void;
  now?: () => number;
};

const MIN_RETRY = 3_000;
const MAX_RETRY = 60_000;
/** A tree read at most this often from screens asking for it; live events and reconnects pull at once. */
export const PULL_EVERY = 30_000;

const quote = (p: string) => `“${basename(p)}”`;

/**
 * One vault's offline state: the outbox of edits made on this device, what each queued save is
 * based on, conflicts held for the user, and ids given to notes created offline. It brings the
 * device's copy up to date (pull) and sends the outbox (replay), oldest edit first, with the same
 * rules as the web app (@nexus/core/offline).
 */
export class VaultSync {
  ops: OutboxOp[] = [];
  /** The server version (text and time) the queued saves of a note sit on. */
  bases: Record<string, Base> = {};
  conflicts: Record<string, HeldConflict> = {};
  /** Temporary id of a note created offline -> its server id, once created. */
  aliases: Record<string, string> = {};
  lastSync: number | null = null;
  readonly ready: Promise<void>;

  private inFlight?: number;
  private store!: LocalStore;
  private writes = serial();
  private pulling: Promise<boolean> | null = null;
  private replaying: Promise<ReplayResult | null> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private retry = MIN_RETRY;
  private lastPull = 0;
  private disposed = false;
  private unsubscribe: () => void = () => undefined;

  constructor(private deps: VaultSyncDeps) {
    this.ready = this.load();
  }

  private now = () => (this.deps.now ?? Date.now)();
  get vault() {
    return this.deps.vault;
  }
  get local() {
    return this.store;
  }

  private async load() {
    this.store = await this.deps.store;
    const v = this.deps.vault;
    this.ops = (await this.store.get<OutboxOp[]>(v, "outbox")) ?? [];
    this.bases = (await this.store.get<Record<string, Base>>(v, "bases")) ?? {};
    this.conflicts = (await this.store.get<Record<string, HeldConflict>>(v, "conflicts")) ?? {};
    this.aliases = (await this.store.get<Record<string, string>>(v, "aliases")) ?? {};
    this.lastSync = (await this.store.get<number>(v, "syncedAt")) ?? null;
    this.publish();
    this.unsubscribe = this.deps.net.subscribe((online) => {
      this.publish();
      if (online) this.kick(0);
    });
    this.kick(0);
  }

  dispose() {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.unsubscribe();
  }

  /* ---------------- reading the queue ---------------- */

  /** The server id for an id the screens hold (a temporary one stays itself until created). */
  resolveId = (id: string) => this.aliases[id] ?? id;
  touches = (id: string) => touches(this.ops, this.resolveId(id));
  queued = (id: string) => queuedText(this.ops, this.resolveId(id));
  get empty() {
    return this.ops.length === 0;
  }
  online = () => this.deps.net.isOnline();

  private publish() {
    this.deps.status.set({
      online: this.deps.net.isOnline(),
      queued: this.ops.length,
      conflicts: Object.keys(this.conflicts).length,
      lastSync: this.lastSync,
    });
  }

  private persist() {
    this.publish();
    const v = this.deps.vault;
    const snapshot = { ops: this.ops, bases: this.bases, conflicts: this.conflicts, aliases: this.aliases };
    return this.writes(async () => {
      await this.store.sql.tx(async (t) => {
        await this.store.set(v, "outbox", snapshot.ops, t);
        await this.store.set(v, "bases", snapshot.bases, t);
        await this.store.set(v, "conflicts", snapshot.conflicts, t);
        await this.store.set(v, "aliases", snapshot.aliases, t);
      });
    });
  }

  /* ---------------- writing to the queue ---------------- */

  /**
   * Queue an edit. `base` is the server text a save was written against: kept for the note's
   * first queued save, so the replay can merge with whatever changed on the server meanwhile.
   */
  async enqueue(op: NewOp, base?: Base): Promise<void> {
    await this.ready;
    if (op.id !== undefined && !isTempId(op.id)) op = { ...op, id: this.resolveId(op.id) };
    if (op.kind === "save" && base && !this.bases[op.id] && !touches(this.ops, op.id)) this.bases[op.id] = base;
    this.ops = enqueue(this.ops, op, this.now(), this.inFlight);
    if (op.kind === "delete") delete this.bases[op.id];
    await this.persist();
    this.kick();
  }

  /** The user settled a held conflict (the note screen saves what they chose). */
  async clearConflict(id: string) {
    await this.ready;
    const real = this.resolveId(id);
    if (!this.conflicts[real]) return;
    delete this.conflicts[real];
    await this.persist();
  }

  heldConflict = (id: string): HeldConflict | null => this.conflicts[this.resolveId(id)] ?? null;

  /** Forget queued entries of a note that was deleted from this device while online. */
  async forget(id: string) {
    await this.ready;
    this.ops = dropId(this.ops, this.resolveId(id), this.inFlight);
    delete this.bases[id];
    await this.persist();
  }

  /* ---------------- scheduling ---------------- */

  /** Send the outbox and refresh the copy soon (debounced), when the server can be reached. */
  kick(delay = 300) {
    if (this.disposed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, delay);
  }

  /** A screen asked for data: refresh the copy if it has not been for a while. */
  pullIfOld() {
    if (this.now() - this.lastPull > PULL_EVERY) this.kick(0);
  }

  private async run() {
    if (this.disposed || !this.deps.net.isOnline()) return;
    const r = this.ops.length ? await this.replay() : null;
    if (r && r.stopped !== "empty") return;
    try {
      await this.pull();
    } catch {
      // Unreachable or a server error: the next reconnect, live event or screen pulls again.
    }
  }

  /* ---------------- pull: server -> device ---------------- */

  /**
   * Bring the device's copy of the vault up to date: read the tree (paths and versions), drop
   * notes the server no longer has, and read the content of every note that changed, in batches.
   * Returns true when anything changed. Throws when the server cannot be reached.
   */
  pull(): Promise<boolean> {
    this.pulling ??= this.doPull().finally(() => {
      this.pulling = null;
    });
    return this.pulling;
  }

  private async doPull(): Promise<boolean> {
    await this.ready;
    const v = this.deps.vault;
    this.deps.status.set({ syncing: true });
    try {
      const tree = await this.call(() => this.deps.api.tree());
      this.lastPull = this.now();
      const { stale, removed } = await this.store.replaceTree(v, tree);
      const textOf = (id: string) => queuedText(this.ops, id)?.content;
      for (let i = 0; i < stale.length; i += NOTES_BATCH_MAX) {
        const notes = await this.call(() => this.deps.sync.notes(stale.slice(i, i + NOTES_BATCH_MAX)));
        await this.store.putNotes(v, notes, textOf);
      }
      this.lastSync = this.now();
      await this.store.set(v, "syncedAt", this.lastSync);
      this.publish();
      const changed = stale.length > 0 || removed.length > 0;
      this.deps.onData({ tree: true, notes: stale, removed });
      return changed;
    } finally {
      this.deps.status.set({ syncing: !!this.replaying });
    }
  }

  /** Read the content of one note now (opening a note whose content is not on the device yet). */
  async fetchNote(id: string): Promise<void> {
    await this.ready;
    const [n] = await this.call(() => this.deps.sync.notes([id]));
    if (!n) throw new ApiError("This note was deleted.", 404);
    await this.store.putNotes(this.deps.vault, [n], (x) => queuedText(this.ops, x)?.content);
  }

  /** A request that tells connectivity what happened. */
  async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      const r = await fn();
      this.deps.net.markReachable();
      return r;
    } catch (e) {
      if (statusOf(e) === 0) this.deps.net.markUnreachable();
      else if (statusOf(e) > 0) this.deps.net.markReachable();
      throw e;
    }
  }

  /* ---------------- replay: device -> server ---------------- */

  /** Send the outbox, oldest edit first. Resolves when this replay ends. */
  replay(): Promise<ReplayResult | null> {
    this.replaying ??= this.doReplay().finally(() => {
      this.replaying = null;
      this.deps.status.set({ syncing: !!this.pulling });
    });
    return this.replaying;
  }

  private async doReplay(): Promise<ReplayResult | null> {
    await this.ready;
    if (!this.ops.length || !this.deps.net.isOnline()) return null;
    this.deps.status.set({ syncing: true });
    const { api } = this.deps;
    const v = this.deps.vault;
    const result = await replay({
      create: (path, content) => this.call(() => api.create(path, content)),
      rename: (id, path) => this.call(() => api.rename(id, path)),
      remove: async (id) => {
        await this.call(() => api.remove(id));
        await this.store.removeNotes(v, [id]);
      },
      save: (op) => this.replaySave(op),
      folder: (op) => this.replayFolder(op),
      head: () => this.ops[0],
      begin: (seq) => void (this.inFlight = seq),
      finish: async (seq) => {
        const done = this.ops.find((o) => o.seq === seq);
        this.ops = this.ops.filter((o) => o.seq !== seq);
        this.inFlight = undefined;
        if (done?.id !== undefined && !touches(this.ops, done.id)) delete this.bases[done.id];
        await this.persist();
      },
      created: async (op, ref) => {
        this.ops = remapId(this.ops, op.id, ref.id);
        this.aliases[op.id] = ref.id;
        if (this.bases[op.id]) {
          this.bases[ref.id] = this.bases[op.id];
          delete this.bases[op.id];
        }
        await this.store.removeNotes(v, [op.id]);
        await this.persist();
        this.deps.onData({ tree: true, notes: [op.id] });
      },
      dropped: (op, err) => {
        const why = err instanceof ApiError ? err.message : "The server refused it.";
        this.deps.onNotice?.(
          op.id === undefined ? `Couldn’t sync a folder change. ${why}` : `Couldn’t sync a change to a note. ${why}`,
        );
      },
    });
    this.inFlight = undefined;
    if (result.stopped === "serverError") {
      this.kick(this.retry);
      this.retry = Math.min(this.retry * 2, MAX_RETRY);
    } else this.retry = MIN_RETRY;
    if (result.synced || result.conflicts) this.deps.onData({ tree: true });
    return result;
  }

  /**
   * A queued save, sent against the version it was written on. A 409 merges line by line with
   * the server's text when the base text is known (@nexus/core/merge3); same-line edits are held
   * as a conflict for the user, who settles them in the compare sheet when they open the note.
   */
  private async replaySave(op: SaveOp): Promise<SaveOutcome> {
    const v = this.deps.vault;
    const base: Base | undefined = op.chained || op.base ? this.bases[op.id] : undefined;
    const baseAt = op.chained ? base?.updatedAt : op.base;
    const done = async (content: string, updatedAt: string) => {
      this.bases[op.id] = { content, updatedAt };
      await this.store.saved(v, op.id, content, updatedAt);
      this.deps.onData({ notes: [op.id] });
      return "done" as const;
    };
    try {
      const r = await this.call(() => this.deps.api.save(op.id, op.content, baseAt));
      return await done(op.content, r.updatedAt);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 409) throw e;
      const note = (e.data as Partial<NoteConflict> | undefined)?.note;
      if (!note) throw e;
      const theirs = { content: note.content, updatedAt: note.updatedAt };
      const merged = base ? merge3(base.content, op.content, theirs.content) : null;
      if (merged !== null) {
        if (merged === theirs.content) return await done(merged, theirs.updatedAt);
        const r = await this.call(() => this.deps.api.save(op.id, merged, theirs.updatedAt));
        return await done(merged, r.updatedAt);
      }
      this.conflicts[op.id] = { mine: op.content, theirs, at: this.now() };
      this.bases[op.id] = theirs;
      await this.persist();
      this.deps.onConflict?.(op.id);
      return "conflict";
    }
  }

  /** A folder edit, checked against the server's tree as it is now (@nexus/core/offline/folders). */
  private async replayFolder(op: FolderOp): Promise<"done" | "conflict"> {
    const { api } = this.deps;
    if (op.kind === "mkdir") {
      await this.call(() => api.mkdir(op.path));
      return "done";
    }
    const tree = await this.call(() => api.tree());
    if (op.kind === "mvdir") {
      const plan = planFolderRename(tree, op.from, op.to);
      if (plan.kind === "done") return "done";
      if (plan.kind === "missing") {
        this.deps.onNotice?.(`${quote(op.from)} was renamed or deleted on another device, so it wasn’t renamed to ${quote(op.to)}.`);
        return "conflict";
      }
      await this.call(() => api.mvdir(op.from, plan.to));
      if (!plan.renamed) return "done";
      this.deps.onNotice?.(`${quote(op.to)} already had notes with the same names, so the folder renamed offline is now ${quote(plan.to)}.`);
      return "conflict";
    }
    const plan = planFolderDelete(tree, op.path, op.notes);
    if (plan.whole) await this.call(() => api.rmdir(op.path));
    for (const id of plan.remove) {
      try {
        await this.call(() => api.remove(id));
      } catch (e) {
        if (statusOf(e) !== 404) throw e;
      }
    }
    if (plan.whole) return "done";
    this.deps.onNotice?.(
      `${quote(op.path)} changed on another device after you deleted it here, so ${plan.kept} ${plan.kept === 1 ? "note was" : "notes were"} kept in it.`,
    );
    return "conflict";
  }
}

export { isTempId, movePath, normalizePath, within };
