import { VAULT_HEADER, type VaultSummary } from "./types";
import { ApiError, type Api } from "./client";

/** A file chosen on the device for an import: a .zip of a vault, or .md / .canvas notes. */
export type PickedFile = { uri: string; name: string; mimeType?: string | null };
export type ImportPlan = { conflicts: string[]; attachmentConflicts: string[]; total: number; attachments: number };
export type ImportResult = {
  created: number;
  updated: number;
  skipped?: { path: string; reason: string }[];
  attachments?: { created: number; updated: number };
};

/** Vault management: the same endpoints as the web's Manage vaults dialog and Settings → Vault. */
export const vaultsApi = (api: Api) => {
  const { config } = api;

  /** POST /api/vault/import (multipart): the dry run lists what would be replaced and writes nothing. */
  async function upload<T>(files: PickedFile[], vaultId: string, dryRun: boolean): Promise<T> {
    const form = new FormData();
    for (const f of files) {
      // React Native's FormData takes a file as { uri, name, type }.
      form.append("file", { uri: f.uri, name: f.name, type: f.mimeType || (f.name.endsWith(".zip") ? "application/zip" : "text/markdown") } as unknown as Blob);
    }
    const headers: Record<string, string> = { Accept: "application/json", [VAULT_HEADER]: vaultId };
    const cookie = await config.cookie();
    if (cookie) headers.Cookie = cookie;
    let res: Response;
    try {
      res = await (config.fetch ?? fetch)(`${config.baseUrl()}/api/vault/import${dryRun ? "?dryRun=1" : ""}`, {
        method: "POST",
        headers,
        body: form,
        credentials: cookie ? "omit" : "same-origin",
      });
    } catch {
      throw new ApiError("You appear to be offline. Check your connection and try again.", 0);
    }
    const data: unknown = await res.json().catch(() => ({}));
    if (res.status === 401) throw new ApiError("Your session ended. Sign in again.", 401);
    if (!res.ok) {
      const error = (data as { error?: unknown }).error;
      throw new ApiError(typeof error === "string" ? error : res.status === 413 ? "That upload is too large." : "The import didn’t work.", res.status, data);
    }
    return data as T;
  }

  return {
    create: (name: string) => api.request<VaultSummary>("/api/vaults", { method: "POST", body: { name }, vault: null }),
    rename: (id: string, name: string) =>
      api.request<Pick<VaultSummary, "id" | "name" | "createdAt">>(`/api/vaults/${encodeURIComponent(id)}`, { method: "PATCH", body: { name }, vault: null }),
    /** `confirm`: the vault's exact name, as the user typed it. */
    remove: (id: string, confirm: string) =>
      api.request<{ ok: true }>(`/api/vaults/${encodeURIComponent(id)}`, { method: "DELETE", body: { confirm }, vault: null }),
    importPlan: (files: PickedFile[], vaultId: string) => upload<Partial<ImportPlan>>(files, vaultId, true),
    importFiles: (files: PickedFile[], vaultId: string) => upload<ImportResult>(files, vaultId, false),
    /** URL and headers for GET /api/vault/export (a .zip), for a native download. */
    exportRequest: async (vaultId: string) => {
      const headers: Record<string, string> = { [VAULT_HEADER]: vaultId };
      const cookie = await config.cookie();
      if (cookie) headers.Cookie = cookie;
      return { url: `${config.baseUrl()}/api/vault/export`, headers };
    },
  };
};
