import type { AiProvider } from "@/db/schema";

/*
 * Provider base URLs. A base URL is the address the official SDK is pointed at: the Anthropic SDK
 * appends "/v1/messages" and "/v1/models", the OpenAI SDK appends "/chat/completions" and "/models".
 * Shared by the settings form (client) and the server, so both apply the same rules.
 */

export type Preset = { id: string; label: string; provider: AiProvider; baseUrl: string; hint: string };

export const PRESETS: Preset[] = [
  { id: "anthropic", label: "Anthropic", provider: "anthropic", baseUrl: "https://api.anthropic.com", hint: "A key from the Claude Console" },
  {
    id: "commandcode",
    label: "Command Code (Anthropic API)",
    provider: "anthropic",
    // The SDK appends /v1/messages: Command Code serves it at /provider/v1/messages.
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

export const DEFAULT_BASE_URL: Record<AiProvider, string> = {
  anthropic: "https://api.anthropic.com",
  openai: "https://api.openai.com/v1",
};

/** Command Code honours `x-cmd-zdr: 1` (zero data retention); zero retention defaults on there. */
export const isCommandCode = (baseUrl: string) => {
  try {
    return new URL(baseUrl).hostname === "api.commandcode.ai";
  } catch {
    return false;
  }
};

export const MAX_BASE_URL = 300;

export type UrlRules = {
  /** Development and tests: http and any port, for a provider on this machine. */
  allowLocal: boolean;
};

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Checks and normalises a base URL. Returns the URL without a trailing slash, or an error message.
 * Rules: https only (http only for localhost when local providers are allowed), no user name or
 * password, no query or fragment, the default port unless local providers are allowed.
 */
export function checkBaseUrl(raw: string, rules: UrlRules): { ok: true; url: string } | { ok: false; error: string } {
  const text = raw.trim();
  if (!text) return { ok: false, error: "Enter the provider’s base URL." };
  if (text.length > MAX_BASE_URL) return { ok: false, error: "That URL is too long." };
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return { ok: false, error: "That is not a valid URL." };
  }
  const local = rules.allowLocal && LOCAL_HOSTS.has(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return { ok: false, error: "The URL must start with https://." };
  if (u.username || u.password) return { ok: false, error: "Leave the user name and password out of the URL." };
  if (u.search || u.hash) return { ok: false, error: "Leave query strings and fragments out of the URL." };
  if (u.port && !rules.allowLocal) return { ok: false, error: "Use the provider’s standard https port." };
  return { ok: true, url: u.href.replace(/\/+$/, "") };
}

/** Same host (and scheme and port): a stored key may follow a base URL change only within one origin. */
export function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}
