import { extractTags, extractWikiLinks, linkKey } from "@nexus/core/links";
import { parseFrontmatter, splitFrontmatter } from "@nexus/core/markdown";
import type { Backlink, NoteTree, SyncNote } from "@nexus/core/api-types";
import { migrate } from "./schema";
import type { Param, Sql } from "./sql";

/** A note as the device keeps it: the server's version, and its content once fetched. */
export type StoredNote = {
  id: string;
  path: string;
  name: string;
  updatedAt: string;
  createdAt: string | null;
  /** null until fetched. */
  content: string | null;
  /** The version `content` was read at; differs from updatedAt while a newer one waits to be fetched. */
  contentAt: string | null;
  frontmatter: Record<string, unknown> | null;
};

type NoteRow = {
  id: string;
  path: string;
  name: string;
  updated_at: string;
  created_at: string | null;
  content: string | null;
  content_at: string | null;
  frontmatter: string | null;
};

const toNote = (r: NoteRow): StoredNote => ({
  id: r.id,
  path: r.path,
  name: r.name,
  updatedAt: r.updated_at,
  createdAt: r.created_at,
  content: r.content,
  contentAt: r.content_at,
  frontmatter: r.frontmatter ? (JSON.parse(r.frontmatter) as Record<string, unknown>) : null,
});

/** Versions compare as instants: the server and a live event may write the same time differently. */
export const sameVersion = (a: string | null | undefined, b: string | null | undefined) => {
  if (!a || !b) return a === b;
  const x = Date.parse(a);
  const y = Date.parse(b);
  return Number.isNaN(x) || Number.isNaN(y) ? a === b : x === y;
};

const CONTEXT_MAX = 200;
/** SQLite's default limit on bound parameters is 999 on older builds: stay well under it. */
const CHUNK = 400;

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

/** Outgoing link targets and tags of a note, the way the server indexes them (apps/web src/lib/notes.ts). */
export function indexOf(content: string) {
  const targets = new Set<string>();
  for (const l of extractWikiLinks(content)) if (l.target) targets.add(linkKey(l.target));
  let fm: Record<string, unknown> = {};
  try {
    fm = parseFrontmatter(splitFrontmatter(content).yaml);
  } catch {
    // Broken frontmatter indexes no frontmatter tags, as on the server.
  }
  return { targets: [...targets], tags: extractTags(content, fm) };
}

/** The first line of `content` that links to one of `keys`, trimmed for display (as the server does). */
function linkContext(content: string, keys: Set<string>): string | null {
  const hit = extractWikiLinks(content).find((l) => keys.has(linkKey(l.target)));
  if (!hit) return null;
  const start = content.lastIndexOf("\n", hit.from) + 1;
  const end = content.indexOf("\n", hit.to);
  const line = content.slice(start, end === -1 ? undefined : end).trim();
  return line.length > CONTEXT_MAX ? `${line.slice(0, CONTEXT_MAX - 3)}…` : line;
}

/**
 * The device's copy of the vaults this user opened: the server's notes and folders, the indexes
 * offline reads need (links, tags, full text), and small per-vault values (the outbox and friends).
 * It holds only what the server said; queued edits live in the outbox and are applied on top by
 * the repository, except in the full-text index, which shows the text as this device sees it.
 */
export class LocalStore {
  private constructor(readonly sql: Sql) {}

  static async open(sql: Sql): Promise<LocalStore> {
    await migrate(sql);
    return new LocalStore(sql);
  }

  close() {
    return this.sql.close();
  }

  /* ---------------- small values ---------------- */

  async get<T>(vault: string, key: string): Promise<T | undefined> {
    const row = await this.sql.first<{ value: string }>("SELECT value FROM kv WHERE vault = ? AND key = ?", [vault, key]);
    return row ? (JSON.parse(row.value) as T) : undefined;
  }

  async set(vault: string, key: string, value: unknown, sql: Sql = this.sql): Promise<void> {
    if (value === undefined) {
      await sql.run("DELETE FROM kv WHERE vault = ? AND key = ?", [vault, key]);
      return;
    }
    await sql.run("INSERT INTO kv (vault, key, value) VALUES (?, ?, ?) ON CONFLICT (vault, key) DO UPDATE SET value = excluded.value", [
      vault,
      key,
      JSON.stringify(value),
    ]);
  }

  /**
   * What only this device has, across every vault: queued edits not yet on the server and edits
   * the server held as conflicts. Sign-out deletes the file, so it asks before losing these.
   */
  async unsynced(): Promise<{ queued: number; conflicts: number }> {
    const rows = await this.sql.all<{ key: string; value: string }>("SELECT key, value FROM kv WHERE key IN ('outbox', 'conflicts')");
    let queued = 0;
    let conflicts = 0;
    for (const r of rows) {
      const v = JSON.parse(r.value) as unknown;
      if (r.key === "outbox") queued += Array.isArray(v) ? v.length : 0;
      else conflicts += v && typeof v === "object" ? Object.keys(v).length : 0;
    }
    return { queued, conflicts };
  }

  /* ---------------- reads ---------------- */

  async tree(vault: string): Promise<NoteTree> {
    const notes = await this.sql.all<{ id: string; path: string; name: string; updated_at: string }>(
      "SELECT id, path, name, updated_at FROM notes WHERE vault = ? ORDER BY path",
      [vault],
    );
    const folders = await this.sql.all<{ path: string }>("SELECT path FROM folders WHERE vault = ? ORDER BY path", [vault]);
    return {
      notes: notes.map((n) => ({ id: n.id, path: n.path, name: n.name, updatedAt: n.updated_at })),
      folders: folders.map((f) => f.path),
    };
  }

  async note(vault: string, id: string): Promise<StoredNote | null> {
    const row = await this.sql.first<NoteRow>("SELECT * FROM notes WHERE vault = ? AND id = ?", [vault, id]);
    return row ? toNote(row) : null;
  }

  /** Notes with their content, all of the vault or the given ids. */
  async notes(vault: string, ids?: string[]): Promise<StoredNote[]> {
    if (!ids) return (await this.sql.all<NoteRow>("SELECT * FROM notes WHERE vault = ?", [vault])).map(toNote);
    const out: StoredNote[] = [];
    for (const part of chunks(ids)) {
      const rows = await this.sql.all<NoteRow>(
        `SELECT * FROM notes WHERE vault = ? AND id IN (${part.map(() => "?").join(",")})`,
        [vault, ...part],
      );
      out.push(...rows.map(toNote));
    }
    return out;
  }

  /** Ids whose content is missing or older than the version the tree names. */
  async staleIds(vault: string): Promise<string[]> {
    const rows = await this.sql.all<{ id: string; updated_at: string; content_at: string | null }>(
      "SELECT id, updated_at, content_at FROM notes WHERE vault = ?",
      [vault],
    );
    return rows.filter((r) => !sameVersion(r.content_at, r.updated_at)).map((r) => r.id);
  }

  async tagsOf(vault: string, ids: string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    for (const part of chunks(ids)) {
      const rows = await this.sql.all<{ note: string; tag: string }>(
        `SELECT note, tag FROM tags WHERE vault = ? AND note IN (${part.map(() => "?").join(",")})`,
        [vault, ...part],
      );
      for (const r of rows) out.set(r.note, [...(out.get(r.note) ?? []), r.tag]);
    }
    return out;
  }

  /** Notes linking to this one by name or by path, with the line of their first link. */
  async backlinks(vault: string, n: { id: string; name: string; path: string }): Promise<Backlink[]> {
    const keys = [...new Set([linkKey(n.name), linkKey(n.path)])];
    const rows = await this.sql.all<{ id: string; path: string; name: string; content: string | null }>(
      `SELECT DISTINCT notes.id, notes.path, notes.name, notes.content FROM links
       JOIN notes ON notes.vault = links.vault AND notes.id = links.src
       WHERE links.vault = ? AND links.target IN (${keys.map(() => "?").join(",")}) AND notes.id <> ?
       ORDER BY notes.path LIMIT 500`,
      [vault, ...keys, n.id],
    );
    const set = new Set(keys);
    return rows.map((r) => ({ id: r.id, path: r.path, name: r.name, context: r.content ? linkContext(r.content, set) : null }));
  }

  /** Ids whose full text matches an FTS5 query. */
  async match(vault: string, query: string): Promise<string[]> {
    const rows = await this.sql.all<{ id: string }>("SELECT id FROM notes_fts WHERE vault = ? AND notes_fts MATCH ?", [vault, query]);
    return rows.map((r) => r.id);
  }

  /* ---------------- writes ---------------- */

  /**
   * The server's tree: note paths and versions, and folders. Notes it no longer has are dropped
   * with their indexes. Returns the ids whose content must be fetched, and the ids dropped.
   */
  async replaceTree(vault: string, tree: NoteTree): Promise<{ stale: string[]; removed: string[] }> {
    return this.sql.tx(async (t) => {
      const have = new Map(
        (await t.all<{ id: string; content_at: string | null }>("SELECT id, content_at FROM notes WHERE vault = ?", [vault])).map((r) => [
          r.id,
          r.content_at,
        ]),
      );
      const keep = new Set<string>();
      const stale: string[] = [];
      for (const n of tree.notes) {
        keep.add(n.id);
        await t.run(
          `INSERT INTO notes (vault, id, path, name, updated_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (vault, id) DO UPDATE SET path = excluded.path, name = excluded.name, updated_at = excluded.updated_at`,
          [vault, n.id, n.path, n.name, n.updatedAt],
        );
        if (!sameVersion(have.get(n.id), n.updatedAt)) stale.push(n.id);
        // A rename changes the name the full-text index matches.
        await t.run("UPDATE notes_fts SET name = ? WHERE vault = ? AND id = ?", [n.name, vault, n.id]);
      }
      const removed = [...have.keys()].filter((id) => !keep.has(id));
      await this.dropRows(t, vault, removed);
      await t.run("DELETE FROM folders WHERE vault = ?", [vault]);
      for (const f of tree.folders) await t.run("INSERT OR IGNORE INTO folders (vault, path) VALUES (?, ?)", [vault, f]);
      return { stale, removed };
    });
  }

  /**
   * Notes read from the server, with content. `textOf` gives the text this device shows for a note
   * when it differs from the server's (a queued edit), for the full-text index.
   */
  async putNotes(vault: string, notes: SyncNote[], textOf: (id: string) => string | undefined = () => undefined): Promise<void> {
    if (!notes.length) return;
    await this.sql.tx(async (t) => {
      for (const n of notes) {
        await t.run(
          `INSERT INTO notes (vault, id, path, name, updated_at, created_at, content, content_at, frontmatter)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (vault, id) DO UPDATE SET path = excluded.path, name = excluded.name, updated_at = excluded.updated_at,
             created_at = excluded.created_at, content = excluded.content, content_at = excluded.content_at,
             frontmatter = excluded.frontmatter`,
          [vault, n.id, n.path, n.name, n.updatedAt, n.createdAt, n.content, n.updatedAt, n.frontmatter ? JSON.stringify(n.frontmatter) : null],
        );
        await this.indexIn(t, vault, n.id, n.name, n.content, textOf(n.id) ?? n.content);
      }
    });
  }

  /** The text this device shows for a note changed (a queued edit, or one just saved). */
  async indexText(vault: string, id: string, name: string, text: string): Promise<void> {
    await this.sql.tx(async (t) => {
      await t.run("DELETE FROM notes_fts WHERE vault = ? AND id = ?", [vault, id]);
      await t.run("INSERT INTO notes_fts (vault, id, name, body) VALUES (?, ?, ?, ?)", [vault, id, name, text]);
    });
  }

  /** A save the server accepted: its text is now the server's version. */
  async saved(vault: string, id: string, content: string, updatedAt: string): Promise<void> {
    await this.sql.tx(async (t) => {
      const row = await t.first<{ name: string }>("SELECT name FROM notes WHERE vault = ? AND id = ?", [vault, id]);
      if (!row) return;
      await t.run("UPDATE notes SET content = ?, content_at = ?, updated_at = ? WHERE vault = ? AND id = ?", [content, updatedAt, updatedAt, vault, id]);
      await this.indexIn(t, vault, id, row.name, content, content);
    });
  }

  async removeNotes(vault: string, ids: string[]): Promise<void> {
    if (!ids.length) return;
    await this.sql.tx((t) => this.dropRows(t, vault, ids));
  }

  private async dropRows(t: Sql, vault: string, ids: string[]) {
    for (const part of chunks(ids)) {
      const marks = part.map(() => "?").join(",");
      const params: Param[] = [vault, ...part];
      await t.run(`DELETE FROM notes WHERE vault = ? AND id IN (${marks})`, params);
      await t.run(`DELETE FROM links WHERE vault = ? AND src IN (${marks})`, params);
      await t.run(`DELETE FROM tags WHERE vault = ? AND note IN (${marks})`, params);
      await t.run(`DELETE FROM notes_fts WHERE vault = ? AND id IN (${marks})`, params);
    }
  }

  /** Links and tags from the server's text; full text from the text this device shows. */
  private async indexIn(t: Sql, vault: string, id: string, name: string, content: string, shown: string) {
    const { targets, tags } = indexOf(content);
    await t.run("DELETE FROM links WHERE vault = ? AND src = ?", [vault, id]);
    await t.run("DELETE FROM tags WHERE vault = ? AND note = ?", [vault, id]);
    for (const target of targets) await t.run("INSERT INTO links (vault, src, target) VALUES (?, ?, ?)", [vault, id, target]);
    for (const tag of tags) await t.run("INSERT INTO tags (vault, note, tag) VALUES (?, ?, ?)", [vault, id, tag]);
    await t.run("DELETE FROM notes_fts WHERE vault = ? AND id = ?", [vault, id]);
    await t.run("INSERT INTO notes_fts (vault, id, name, body) VALUES (?, ?, ?, ?)", [vault, id, name, shown]);
  }
}
