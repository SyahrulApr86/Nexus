import type {
  NoteDetail,
  CreatedNote,
  SearchOptions,
  SearchResult,
  TagCount,
  NoteTree,
  VaultSummary,
} from "@/api/types";
import { VAULT_HEADER } from "@/api/types";

/**
 * The Nexus HTTP API as the phone uses it: the same endpoints and shapes as the web workspace
 * (src/components/workspace/api.ts), authenticated with the Better Auth session cookie that the
 * Expo client keeps in SecureStore. React Native's fetch is not a browser, so it sends no Origin
 * or Sec-Fetch-Site and the server's same-origin guard lets it through (src/lib/session.ts).
 */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    /** Parsed JSON body of the failed response (a 409 carries the server's note). */
    public data?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type ApiConfig = {
  baseUrl: () => string;
  /** The Cookie header value for the current session, or "" when signed out. */
  cookie: () => Promise<string>;
  /** Active vault id, or null for the user's default vault. */
  vault: () => string | null;
  fetch?: typeof fetch;
};

function fallbackMessage(status: number) {
  if (status === 413) return "That is too large to upload.";
  if (status >= 500) return "Nexus couldn’t finish that. Try again in a moment.";
  return "That didn’t work. Try again.";
}

export function createApi(config: ApiConfig) {
  const doFetch = config.fetch ?? fetch;

  async function req<T>(path: string, init: { method?: string; body?: unknown; vault?: string | null } = {}): Promise<T> {
    const vault = init.vault === undefined ? config.vault() : init.vault;
    const headers: Record<string, string> = { Accept: "application/json" };
    const cookie = await config.cookie();
    if (cookie) headers.Cookie = cookie;
    if (vault) headers[VAULT_HEADER] = vault;
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    let res: Response;
    try {
      res = await doFetch(config.baseUrl() + path, {
        method: init.method ?? "GET",
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        // The cookie is set by hand above; a platform cookie jar must not add or replace it. Without
        // one (the web build in development) the browser's same-origin cookie is used.
        credentials: cookie ? "omit" : "same-origin",
      });
    } catch {
      throw new ApiError("You appear to be offline. Check your connection and try again.", 0);
    }
    if (res.status === 401) throw new ApiError("Your session ended. Sign in again.", 401);
    const data: unknown = await res.json().catch(() => ({}));
    if (!res.ok) {
      const { error, message: detail } = data as { error?: unknown; message?: unknown };
      // Some routes send a code in `error` and the sentence for people in `message` (the AI routes).
      const message =
        typeof detail === "string" && detail
          ? detail
          : typeof error === "string" && error !== "conflict"
            ? error
            : fallbackMessage(res.status);
      throw new ApiError(res.status === 409 ? "This note changed somewhere else." : message, res.status, data);
    }
    return data as T;
  }

  return {
    /** Any JSON endpoint, with the session, vault header and error handling above. Feature modules
     * under src/api/ (sync, history, graph, canvas, ai, …) build on this instead of growing this file. */
    request: req,
    /** For URLs the app hands to a native view (an image source): the server, session and vault headers. */
    endpoint: async (path: string) => {
      const headers: Record<string, string> = {};
      const cookie = await config.cookie();
      if (cookie) headers.Cookie = cookie;
      const vault = config.vault();
      if (vault) headers[VAULT_HEADER] = vault;
      return { uri: config.baseUrl() + path, headers };
    },
    tree: () => req<NoteTree>("/api/notes"),
    get: (id: string) => req<NoteDetail>(`/api/notes/${encodeURIComponent(id)}`),
    create: (path: string, content = "") => req<CreatedNote>("/api/notes", { method: "POST", body: { path, content } }),
    /** `baseUpdatedAt`: the server version this text is based on; a newer one answers 409. */
    save: (id: string, content: string, baseUpdatedAt?: string) =>
      req<{ id: string; updatedAt: string }>(`/api/notes/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: { content, baseUpdatedAt },
      }),
    rename: (id: string, path: string) =>
      req<CreatedNote & { updatedLinks: number }>(`/api/notes/${encodeURIComponent(id)}`, { method: "PATCH", body: { path } }),
    remove: (id: string) => req<unknown>(`/api/notes/${encodeURIComponent(id)}`, { method: "DELETE" }),
    resolve: (target: string, create = false) =>
      req<Partial<CreatedNote> & { id: string | null; created?: boolean }>("/api/resolve", {
        method: "POST",
        body: { target, create },
      }),
    search: async (q: string, opts: SearchOptions = {}): Promise<SearchResult> => {
      const p = new URLSearchParams({ q });
      if (opts.sort && opts.sort !== "relevance") p.set("sort", opts.sort);
      if (opts.offset) p.set("offset", String(opts.offset));
      if (opts.limit) p.set("limit", String(opts.limit));
      const r = await req<Partial<SearchResult>>(`/api/search?${p}`);
      return {
        hits: (r.hits ?? []).map((h) => ({ ...h, snippets: h.snippets ?? (h.snippet ? [h.snippet] : []) })),
        hasMore: !!r.hasMore,
        capped: !!r.capped,
        suggestion: r.suggestion || null,
        fuzzy: !!r.fuzzy,
        terms: Array.isArray(r.terms) ? r.terms : [],
      };
    },
    tags: () => req<TagCount[]>("/api/tags"),
    mkdir: (path: string) => req<unknown>("/api/folders", { method: "POST", body: { path } }),
    mvdir: (from: string, to: string) => req<unknown>("/api/folders", { method: "PATCH", body: { from, to } }),
    rmdir: (path: string) => req<unknown>(`/api/folders?path=${encodeURIComponent(path)}`, { method: "DELETE" }),
    vaults: () => req<VaultSummary[]>("/api/vaults", { vault: null }),
    vault: () => req<{ id: string; name: string }>("/api/vault"),
    /** Server address and session, for downloads that are not JSON (vault export). */
    config,
  };
}

export type Api = ReturnType<typeof createApi>;
