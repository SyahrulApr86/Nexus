import * as SQLite from "expo-sqlite";
import { serial, type Param, type Sql } from "./sql";

type Conn = Pick<SQLite.SQLiteDatabase, "execAsync" | "runAsync" | "getAllAsync" | "getFirstAsync">;

function wrap(conn: Conn, db: SQLite.SQLiteDatabase, queue: ReturnType<typeof serial>): Sql {
  return {
    exec: (source) => conn.execAsync(source),
    run: async (source, params: Param[] = []) => {
      await conn.runAsync(source, params);
    },
    all: <T>(source: string, params: Param[] = []) => conn.getAllAsync<T>(source, params),
    first: <T>(source: string, params: Param[] = []) => conn.getFirstAsync<T>(source, params),
    // Transactions run one at a time; an exclusive transaction keeps other queries out of it.
    tx: <T>(fn: (sql: Sql) => Promise<T>) =>
      queue(async () => {
        let out!: T;
        await db.withExclusiveTransactionAsync(async (txn) => {
          out = await fn(wrap(txn, db, queue));
        });
        return out;
      }),
    close: () => db.closeAsync(),
  };
}

/** Opens (creating when needed) a database file in the app's private storage. */
export async function openSql(name: string): Promise<Sql> {
  const db = await SQLite.openDatabaseAsync(name);
  await db.execAsync("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  return wrap(db, db, serial());
}

/** Deletes a database file. Close it first. */
export async function deleteSql(name: string): Promise<void> {
  await SQLite.deleteDatabaseAsync(name).catch(() => undefined);
}
