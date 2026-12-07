import { basename, normalizePath, parseFrontmatter, splitFrontmatter } from "@nexus/core/markdown";
import {
  TEMP_PREFIX,
  deletedWithFolder,
  findInTree,
  isTempId,
  overlayTree,
  queuedPath,
  within,
  type CreateOp,
} from "@nexus/core/offline/outbox";
import { statusOf } from "@nexus/core/offline/replay";
import { ApiError, type Api } from "@/api/client";
import type { CreatedNote, NoteDetail, NoteTree, SearchOptions, SearchResult, VaultSummary } from "@/api/types";
import type { NotesRepository } from "../repository";
import { saveWithMerge, type Base, type SaveResult } from "../save";
import { searchDocs, ftsQuery, type SearchDoc } from "./search";
import { parseQuery } from "@nexus/core/search-query";
import { sameVersion } from "./store";
import type { VaultSync } from "./sync";

/** Search results read from the device's copy (offline), so the screen can say so. */
export type LocalSearchResult = SearchResult & { local?: boolean };

const offline = (message: string) => new ApiError(message, 0);
const NOT_HERE = "You’re offline, and this note isn’t on this device yet. Connect to open it.";
const NO_COPY = "You’re offline, and this vault hasn’t been synced to this device yet. Connect to the internet to open it.";
const VAULTS_KEY = "_";

function frontmatterOf(text: string): Record<string, unknown> | null {
  try {
    const fm = parseFrontmatter(splitFrontmatter(text).yaml);
    return Object.keys(fm).length ? fm : null;
  } catch {
    return null;
  }
}

function newTempId() {
  const rnd = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${TEMP_PREFIX}${rnd}`;
}

/**
 * The local-first NotesRepository (phase 3): reads come from the device's SQLite copy of the
 * vault with the outbox applied on top; edits go to the server when it can be reached and
 * nothing of the note waits in the outbox, and otherwise queue in the outbox (VaultSync replays
 * them in order). Search asks the server online and the device's full-text index offline.
 */
export function localFirstRepository(api: Api, sync: VaultSync): NotesRepository {
  const v = sync.vault;

  /** Run against the server when it can be reached; `null` when the device should act alone. */
  async function online<T>(fn: () => Promise<T>): Promise<T | null> {
    if (!sync.online()) return null;
    try {
      return await sync.call(fn);
    } catch (e) {
      if (statusOf(e) === 0) return null;
      throw e;
    }
  }

  async function localTree(): Promise<NoteTree> {
    await sync.ready;
    return overlayTree(await sync.local.tree(v), sync.ops);
  }

  /** The device's copy must exist before it can stand in for the server. */
  async function ensureCopy() {
    await sync.ready;
    if (sync.lastSync !== null) return;
    if ((await online(() => sync.pull())) === null) throw offline(NO_COPY);
  }

  async function refreshTree() {
    try {
      await sync.pull();
    } catch {
      // The edit landed; the copy catches up on the next pull.
    }
  }

  const repo: NotesRepository = {
    async tree() {
      await ensureCopy();
      sync.pullIfOld();
      return localTree();
    },

    async note(id) {
      await sync.ready;
      const real = sync.resolveId(id);
      if (isTempId(real)) {
        const c = sync.ops.find((o): o is CreateOp => o.kind === "create" && o.id === real);
        if (!c) throw new ApiError("This note was deleted.", 404);
        const at = new Date(c.at).toISOString();
        return {
          id,
          vaultId: "",
          path: c.path,
          name: basename(c.path),
          content: c.content,
          frontmatter: frontmatterOf(c.content),
          createdAt: at,
          updatedAt: at,
          backlinks: [],
        };
      }
      if (sync.ops.some((o) => o.kind === "delete" && o.id === real) || deletedWithFolder(sync.ops, real))
        throw new ApiError("This note was deleted on this device.", 404);
      let stored = await sync.local.note(v, real);
      const fresh = stored?.content != null && sameVersion(stored.contentAt, stored.updatedAt);
      if (!fresh) {
        const got = await online(() => sync.fetchNote(real));
        if (got !== null) stored = await sync.local.note(v, real);
      }
      if (!stored) {
        if (sync.lastSync === null || !sync.online()) throw offline(NOT_HERE);
        throw new ApiError("This note was deleted.", 404);
      }
      if (stored.content == null) throw offline(NOT_HERE);
      const q = sync.queued(real);
      const path = queuedPath(sync.ops, real, stored.path) ?? stored.path;
      const content = q ? q.content : stored.content;
      return {
        id,
        vaultId: v,
        path,
        name: basename(path),
        content,
        frontmatter: q ? frontmatterOf(content) : stored.frontmatter,
        createdAt: stored.createdAt ?? stored.updatedAt,
        // The version the shown text sits on: what a save is checked against.
        updatedAt: q?.base ?? stored.contentAt ?? stored.updatedAt,
        backlinks: await sync.local.backlinks(v, { id: real, name: basename(path), path }),
      } satisfies NoteDetail;
    },

    async save(id, content, base): Promise<SaveResult> {
      await sync.ready;
      const real = sync.resolveId(id);
      const queue = async (): Promise<SaveResult> => {
        await sync.enqueue({ kind: "save", id: real, content, base: base.updatedAt }, base);
        await sync.local.indexText(v, real, basename((await sync.local.note(v, real))?.path ?? ""), content);
        return { status: "queued", content, updatedAt: base.updatedAt };
      };
      // Queued edits of this note go first: a newer text must never land before an older one.
      if (isTempId(real) || sync.touches(real)) return queue();
      const r = await online(() => saveWithMerge(api.save, real, content, base));
      if (r === null) return queue();
      if (r.status !== "conflict") await sync.local.saved(v, real, r.content, r.updatedAt);
      return r;
    },

    async overwrite(id, content) {
      await sync.ready;
      const real = sync.resolveId(id);
      if (!isTempId(real) && !sync.touches(real)) {
        const r = await online(() => api.save(real, content));
        if (r !== null) {
          await sync.local.saved(v, real, content, r.updatedAt);
          return { updatedAt: r.updatedAt };
        }
      }
      await sync.enqueue({ kind: "save", id: real, content, base: undefined });
      const stored = await sync.local.note(v, real);
      return { updatedAt: stored?.updatedAt ?? new Date(0).toISOString() };
    },

    async create(path, content = "") {
      await sync.ready;
      if (sync.empty) {
        const r = await online(() => api.create(path, content));
        if (r !== null) {
          await refreshTree();
          return r;
        }
      }
      const id = newTempId();
      const p = normalizePath(path) || "Untitled";
      await sync.enqueue({ kind: "create", id, path: p, content });
      await sync.local.indexText(v, id, basename(p), content);
      return { id, path: p, name: basename(p) };
    },

    async rename(id, path) {
      await sync.ready;
      const real = sync.resolveId(id);
      if (!isTempId(real) && sync.empty) {
        const r = await online(() => api.rename(real, path));
        if (r !== null) {
          await refreshTree();
          return { id, path: r.path, name: r.name };
        }
      }
      const p = normalizePath(path);
      await sync.enqueue({ kind: "rename", id: real, path: p });
      return { id, path: p, name: basename(p) };
    },

    async remove(id) {
      await sync.ready;
      const real = sync.resolveId(id);
      if (!isTempId(real) && sync.empty) {
        const r = await online(async () => {
          await api.remove(real);
          return true;
        });
        if (r !== null) {
          await sync.local.removeNotes(v, [real]);
          await refreshTree();
          return;
        }
      }
      await sync.enqueue({ kind: "delete", id: real });
    },

    async mkdir(path) {
      await sync.ready;
      if (sync.empty && (await online(() => api.mkdir(path))) !== null) return void (await refreshTree());
      await sync.enqueue({ kind: "mkdir", path });
    },

    async mvdir(from, to) {
      await sync.ready;
      if (sync.empty && (await online(() => api.mvdir(from, to))) !== null) return void (await refreshTree());
      await sync.enqueue({ kind: "mvdir", from, to });
    },

    async rmdir(path) {
      await sync.ready;
      if (sync.empty && (await online(() => api.rmdir(path))) !== null) return void (await refreshTree());
      // Only the notes this device saw in the folder, at the version it saw, are deleted on replay.
      const tree = await sync.local.tree(v);
      const notes = tree.notes.filter((n) => within(n.path, normalizePath(path))).map((n) => ({ id: n.id, updatedAt: n.updatedAt }));
      await sync.enqueue({ kind: "rmdir", path, notes });
    },

    async resolve(target, create = false) {
      await sync.ready;
      if (sync.empty) {
        const r = await online(() => api.resolve(target, create));
        if (r !== null) {
          if (r.created) await refreshTree();
          return r.id && r.path && r.name ? { id: r.id, path: r.path, name: r.name } : null;
        }
      }
      const hit = findInTree(await localTree(), target);
      if (hit) return { id: hit.id, path: hit.path, name: hit.name } satisfies CreatedNote;
      return create ? repo.create(target.split("#")[0].split("|")[0]) : null;
    },

    async search(q, opts: SearchOptions = {}): Promise<LocalSearchResult> {
      const r = await online(() => api.search(q, opts));
      if (r !== null) return r;
      await sync.ready;
      return { ...(await searchLocal(q, opts)), local: true };
    },

    async vaults(): Promise<VaultSummary[]> {
      await sync.ready;
      const r = await online(() => api.vaults());
      if (r !== null) {
        await sync.local.set(VAULTS_KEY, "vaults", r);
        return r;
      }
      const cached = await sync.local.get<VaultSummary[]>(VAULTS_KEY, "vaults");
      if (!cached) throw offline("You’re offline. Connect to see your vaults.");
      return cached;
    },
  };

  /** Search the device's copy: the full-text index narrows the notes, the query runs on them. */
  async function searchLocal(q: string, opts: SearchOptions): Promise<SearchResult> {
    const node = parseQuery(q);
    const fts = ftsQuery(node);
    const tree = await localTree();
    let ids = tree.notes.map((n) => n.id);
    if (fts) {
      const hit = new Set(await sync.local.match(v, fts).catch(() => ids));
      ids = ids.filter((id) => hit.has(id));
    }
    const stored = new Map((await sync.local.notes(v, ids.filter((id) => !isTempId(id)))).map((n) => [n.id, n]));
    const tags = await sync.local.tagsOf(v, [...stored.keys()]);
    const byId = new Map(tree.notes.map((n) => [n.id, n]));
    const docs: SearchDoc[] = [];
    for (const id of ids) {
      const meta = byId.get(id)!;
      const q2 = sync.queued(id);
      const s = stored.get(id);
      const content = q2?.content ?? s?.content;
      if (content == null) continue;
      docs.push({
        id,
        path: meta.path,
        name: meta.name,
        content,
        tags: tags.get(id) ?? [],
        frontmatter: q2 ? frontmatterOf(content) : (s?.frontmatter ?? null),
        updatedAt: meta.updatedAt,
        createdAt: s?.createdAt ?? null,
      });
    }
    return searchDocs(q, docs, opts);
  }

  return repo;
}

export type { Base };
