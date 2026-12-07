import type { Sql } from "./sql";

/**
 * The offline store's tables. One database file per server and user (see ./open.ts), every row
 * keyed by vault, so switching vaults never mixes them.
 *
 * - notes: the server's version of each note. `content_at` is the version `content` was read at;
 *   when it differs from `updated_at` (or content is null) the content still has to be fetched.
 * - folders, links, tags: what the tree, backlinks and tag search need, rebuilt per note.
 * - notes_fts: FTS5 over name and text as this device sees it (queued edits included).
 * - kv: small JSON values per vault: the outbox, the save bases, held conflicts, temp-id aliases,
 *   the last sync time, the vault list.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE notes (
    vault TEXT NOT NULL,
    id TEXT NOT NULL,
    path TEXT NOT NULL,
    name TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_at TEXT,
    content TEXT,
    content_at TEXT,
    frontmatter TEXT,
    PRIMARY KEY (vault, id)
  );
  CREATE INDEX notes_vault_path ON notes (vault, path);
  CREATE TABLE folders (vault TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY (vault, path));
  CREATE TABLE links (vault TEXT NOT NULL, src TEXT NOT NULL, target TEXT NOT NULL);
  CREATE INDEX links_vault_target ON links (vault, target);
  CREATE INDEX links_vault_src ON links (vault, src);
  CREATE TABLE tags (vault TEXT NOT NULL, note TEXT NOT NULL, tag TEXT NOT NULL);
  CREATE INDEX tags_vault_tag ON tags (vault, tag);
  CREATE INDEX tags_vault_note ON tags (vault, note);
  CREATE VIRTUAL TABLE notes_fts USING fts5(
    vault UNINDEXED, id UNINDEXED, name, body,
    tokenize = 'unicode61 remove_diacritics 2'
  );
  CREATE TABLE kv (vault TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (vault, key));
  `,
];

/** Brings a database up to the newest schema (PRAGMA user_version counts applied migrations). */
export async function migrate(sql: Sql): Promise<void> {
  const row = await sql.first<{ user_version: number }>("PRAGMA user_version");
  const at = row?.user_version ?? 0;
  for (let v = at; v < MIGRATIONS.length; v++) {
    await sql.tx(async (t) => {
      await t.exec(MIGRATIONS[v]);
      await t.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}
