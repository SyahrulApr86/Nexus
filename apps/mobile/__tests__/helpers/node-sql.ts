import { serial, type Param, type Sql } from "@/data/local/sql";

type Stmt = { run: (...p: Param[]) => unknown; all: (...p: Param[]) => unknown[]; get: (...p: Param[]) => unknown };
type NodeDb = { exec: (s: string) => void; prepare: (s: string) => Stmt; close: () => void };

/**
 * The offline store's Sql interface over node:sqlite (Node 22.5+ ships SQLite with FTS5), so
 * Jest runs the real schema, queries and full-text index that expo-sqlite runs on the phone.
 */
export function nodeSql(): Sql {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require("node:sqlite") as { DatabaseSync: new (path: string) => NodeDb };
  const db = new DatabaseSync(":memory:");
  const queue = serial();
  const make = (): Sql => ({
    exec: async (s) => db.exec(s),
    run: async (s, p = []) => void db.prepare(s).run(...p),
    all: async <T,>(s: string, p: Param[] = []) => db.prepare(s).all(...p) as T[],
    first: async <T,>(s: string, p: Param[] = []) => (db.prepare(s).get(...p) as T | undefined) ?? null,
    tx: <T,>(fn: (sql: Sql) => Promise<T>) =>
      queue(async () => {
        db.exec("BEGIN");
        try {
          const out = await fn(make());
          db.exec("COMMIT");
          return out;
        } catch (e) {
          db.exec("ROLLBACK");
          throw e;
        }
      }),
    close: async () => db.close(),
  });
  return make();
}
