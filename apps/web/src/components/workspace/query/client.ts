// The query client lives in @nexus/editor (shared with the mobile editor); this module gives it the
// web app's transport: same-origin requests with the active vault, and the API for task toggles.
import { configureQueryClient } from "@nexus/editor/query/client";
import { ApiError, api, getActiveVault, vaultHeaders } from "../api";

configureQueryClient({
  post: async (body) => {
    const res = await fetch("/api/query", { method: "POST", headers: { "Content-Type": "application/json", ...vaultHeaders() }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json().catch(() => null) };
  },
  vaultKey: () => getActiveVault() ?? "",
  getNote: (id) => api.get(id),
  saveNote: async (id, content, updatedAt) => {
    try {
      await api.save(id, content, updatedAt);
      return { status: 200 };
    } catch (err) {
      if (err instanceof ApiError) return { status: err.status };
      throw err;
    }
  },
});

export * from "@nexus/editor/query/client";
