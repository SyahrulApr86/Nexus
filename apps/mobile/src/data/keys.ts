/** Query keys. Every vault-scoped key starts with the vault, so switching vaults never shows another vault's data. */
export const keys = {
  vault: (vault: string | null) => ["v", vault ?? "default"] as const,
  tree: (vault: string | null) => [...keys.vault(vault), "tree"] as const,
  note: (vault: string | null, id: string) => [...keys.vault(vault), "note", id] as const,
  search: (vault: string | null, q: string, sort: string) => [...keys.vault(vault), "search", q, sort] as const,
  vaults: () => ["vaults"] as const,
};
