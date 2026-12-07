import type { Api } from "./client";

/* Assistant settings (bring your own key) and MCP tokens: the same endpoints as the web settings. */

export type AiProvider = "anthropic" | "openai";

/** GET /api/ai/settings: the key itself never comes back, only whether one is set and its last four. */
export type AiSettings = {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  hasKey: boolean;
  keyLast4: string | null;
  keyUnreadable: boolean;
  zdr: boolean;
  dailyRequests: number;
  dailyTokens: number;
};
export type AiSettingsInput = {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  /** A new key; omitted keeps the stored one (when the base URL's origin is unchanged). */
  apiKey?: string;
  zdr: boolean;
  dailyRequests: number;
  dailyTokens: number;
};
export type AiModel = { id: string; name: string };

/** The web app's presets (apps/web/src/lib/ai/url.ts). */
export const AI_PRESETS: { id: string; label: string; provider: AiProvider; baseUrl: string; hint: string }[] = [
  { id: "anthropic", label: "Anthropic", provider: "anthropic", baseUrl: "https://api.anthropic.com", hint: "A key from the Claude Console" },
  {
    id: "commandcode",
    label: "Command Code (Anthropic API)",
    provider: "anthropic",
    baseUrl: "https://api.commandcode.ai/provider",
    hint: "Claude models billed to your Command Code plan or credits",
  },
  {
    id: "commandcode-openai",
    label: "Command Code (OpenAI API)",
    provider: "openai",
    baseUrl: "https://api.commandcode.ai/provider/v1",
    hint: "GPT and open models billed to your Command Code plan or credits",
  },
  { id: "openai", label: "OpenAI", provider: "openai", baseUrl: "https://api.openai.com/v1", hint: "A key from the OpenAI platform" },
];

export const isCommandCode = (baseUrl: string) => {
  try {
    return new URL(baseUrl).hostname === "api.commandcode.ai";
  } catch {
    return false;
  }
};

export const sameOrigin = (a: string, b: string) => {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
};

export type TokenScope = "read" | "write";
export type ApiToken = {
  id: string;
  name: string;
  prefix: string;
  scope: TokenScope;
  vaultId: string;
  vaultName: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
};
export type CreatedToken = Omit<ApiToken, "vaultName"> & { token: string };

export const TOKEN_EXPIRY: { label: string; days: number | null }[] = [
  { label: "Never", days: null },
  { label: "In 7 days", days: 7 },
  { label: "In 30 days", days: 30 },
  { label: "In 90 days", days: 90 },
  { label: "In 1 year", days: 365 },
];

export const settingsApi = (api: Api) => ({
  ai: () => api.request<{ settings: AiSettings | null; usage: { requests: number; tokens: number } }>("/api/ai/settings", { vault: null }),
  saveAi: (body: AiSettingsInput) => api.request<{ settings: AiSettings }>("/api/ai/settings", { method: "PUT", body, vault: null }),
  removeAiKey: () => api.request<{ ok: true }>("/api/ai/settings/key", { method: "DELETE", vault: null }),
  forgetAi: () => api.request<{ ok: true }>("/api/ai/settings", { method: "DELETE", vault: null }),
  /** Lists the provider's models; doubles as "Test connection". */
  models: (body: { provider: AiProvider; baseUrl: string; apiKey?: string; zdr?: boolean }) =>
    api.request<{ models: AiModel[] }>("/api/ai/models", { method: "POST", body, vault: null }),
  tokens: () => api.request<ApiToken[]>("/api/tokens", { vault: null }),
  createToken: (body: { name: string; scope: TokenScope; vaultId: string; expiresInDays: number | null }) =>
    api.request<CreatedToken>("/api/tokens", { method: "POST", body, vault: null }),
  revokeToken: (id: string) => api.request<{ ok: true }>(`/api/tokens/${encodeURIComponent(id)}`, { method: "DELETE", vault: null }),
});
