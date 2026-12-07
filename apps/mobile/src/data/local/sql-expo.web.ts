import type { Sql } from "./sql";

/**
 * The web target (a layout check) stays remote-only and never opens the offline store, so it does
 * not bundle expo-sqlite (whose web build needs a WASM file and cross-origin isolation headers).
 */
export async function openSql(_name: string): Promise<Sql> {
  throw new Error("The offline store is not available on the web target.");
}

export async function deleteSql(_name: string): Promise<void> {}
