import type { Api } from "@/api/client";
import type { NoteDetail, CreatedNote, SearchOptions, SearchResult, NoteTree, VaultSummary } from "@/api/types";
import { saveWithMerge, type Base, type SaveResult } from "./save";

/**
 * Where screens get vault data. v1 is remote-only (every call is an API request, cached by
 * TanStack Query). Phase 3 adds a SQLite-backed implementation of this same interface (local
 * reads, an outbox for writes, sync on reconnect and on live events), so screens and query
 * hooks do not change when offline support lands. See apps/mobile/README.md, "Data layer".
 */
export interface NotesRepository {
  tree(): Promise<NoteTree>;
  note(id: string): Promise<NoteDetail>;
  save(id: string, content: string, base: Base): Promise<SaveResult>;
  /** Saves without a base version: the user chose to keep this text over the other version. */
  overwrite(id: string, content: string): Promise<{ updatedAt: string }>;
  create(path: string, content?: string): Promise<CreatedNote>;
  rename(id: string, path: string): Promise<CreatedNote>;
  remove(id: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  mvdir(from: string, to: string): Promise<void>;
  rmdir(path: string): Promise<void>;
  /** A [[link]] target to a note id; `create` makes the note when it does not exist. */
  resolve(target: string, create?: boolean): Promise<CreatedNote | null>;
  search(q: string, opts?: SearchOptions): Promise<SearchResult>;
  vaults(): Promise<VaultSummary[]>;
}

export function remoteRepository(api: Api): NotesRepository {
  return {
    tree: () => api.tree(),
    note: (id) => api.get(id),
    save: (id, content, base) => saveWithMerge(api.save, id, content, base),
    overwrite: (id, content) => api.save(id, content),
    create: (path, content) => api.create(path, content),
    rename: (id, path) => api.rename(id, path),
    remove: async (id) => {
      await api.remove(id);
    },
    mkdir: async (path) => {
      await api.mkdir(path);
    },
    mvdir: async (from, to) => {
      await api.mvdir(from, to);
    },
    rmdir: async (path) => {
      await api.rmdir(path);
    },
    resolve: async (target, create = false) => {
      const r = await api.resolve(target, create);
      return r.id && r.path && r.name ? { id: r.id, path: r.path, name: r.name } : null;
    },
    search: (q, opts) => api.search(q, opts),
    vaults: () => api.vaults(),
  };
}
