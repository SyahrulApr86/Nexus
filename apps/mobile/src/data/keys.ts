/** Query keys. Every vault-scoped key starts with the vault, so switching vaults never shows another vault's data. */
export const keys = {
  vault: (vault: string | null) => ["v", vault ?? "default"] as const,
  tree: (vault: string | null) => [...keys.vault(vault), "tree"] as const,
  note: (vault: string | null, id: string) => [...keys.vault(vault), "note", id] as const,
  search: (vault: string | null, q: string, sort: string) => [...keys.vault(vault), "search", q, sort] as const,
  vaults: () => ["vaults"] as const,
  bookmarks: (vault: string | null) => [...keys.vault(vault), "bookmarks"] as const,
  attachments: (vault: string | null) => [...keys.vault(vault), "attachments"] as const,
  history: (vault: string | null, id: string) => [...keys.vault(vault), "history", id] as const,
  revision: (vault: string | null, id: string, rev: string) => [...keys.vault(vault), "history", id, rev] as const,
  shares: (vault: string | null, id: string) => [...keys.vault(vault), "shares", id] as const,
};
