/**
 * The few SQLite calls the offline store needs, as an interface, so the store runs on expo-sqlite
 * in the app and on node:sqlite in Jest (__tests__/helpers/node-sql.ts) with the same code.
 */
export type Param = string | number | null;

export interface Sql {
  /** Static SQL, possibly several statements, no parameters. */
  exec(source: string): Promise<void>;
  run(source: string, params?: Param[]): Promise<void>;
  all<T>(source: string, params?: Param[]): Promise<T[]>;
  first<T>(source: string, params?: Param[]): Promise<T | null>;
  /** Runs `fn` in one transaction: all of it lands or none of it does. */
  tx<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Runs async jobs one at a time, in the order they were queued. */
export function serial() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>): Promise<T> => {
    const next = tail.then(job, job);
    tail = next.catch(() => undefined);
    return next;
  };
}
