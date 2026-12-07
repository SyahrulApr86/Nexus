import { prefs } from "@/lib/prefs";

export const DEFAULT_SERVER = "https://nexus.syahrulapriansyah.com";
const KEY = "nexus.server";

const PRIVATE_HOST = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[^.]+\.local)$/i;

export type ServerUrlResult = { ok: true; url: string } | { ok: false; error: string };

/**
 * The origin of a self-hosted Nexus server as typed in Settings. The session cookie travels with
 * every request, so plain http:// is refused unless the server sits on the user's own network.
 */
export function normalizeServerUrl(input: string): ServerUrlResult {
  const raw = input.trim();
  if (!raw) return { ok: false, error: "Enter the address of your Nexus server." };
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { ok: false, error: "That is not a web address." };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, error: "That is not a web address." };
  if (u.protocol === "http:" && !PRIVATE_HOST.test(u.hostname))
    return { ok: false, error: "Use https:// for a server on the internet. Plain http:// works only on your own network." };
  return { ok: true, url: u.origin };
}

/**
 * The web build (development only) talks to Metro's own origin, which proxies /api/* to a local
 * Nexus server (metro.config.js); a browser cannot reach another origin without CORS.
 */
const webDevOrigin = () =>
  process.env.EXPO_OS === "web" && __DEV__ && typeof location !== "undefined" ? location.origin : null;

export const readServerUrl = () => webDevOrigin() ?? prefs.get(KEY) ?? DEFAULT_SERVER;
export const writeServerUrl = (url: string) => prefs.set(KEY, url === DEFAULT_SERVER ? null : url);
