import type { PatchPreferencesBody, PreferencesResponse } from "@nexus/core/preferences";
import type { Api } from "./client";

/** Preferences that follow the user across devices and the web app (GET/PATCH /api/preferences). */
export const preferencesApi = (api: Api) => ({
  get: () => api.request<PreferencesResponse>("/api/preferences", { vault: null }),
  patch: (body: PatchPreferencesBody) => api.request<PreferencesResponse>("/api/preferences", { method: "PATCH", body, vault: null }),
});
