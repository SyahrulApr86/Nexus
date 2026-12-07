import { createApi } from "@/api/client";

type Note = { id: string; path: string; content: string; createdAt: string; updatedAt: string };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const base = (p: string) => p.split("/").pop()!;
const within = (p: string, f: string) => p === f || p.startsWith(`${f}/`);

/**
 * An in-memory Nexus server behind fetch: the routes the phone's offline layer uses, with the
 * real 409 rule (a save names the version it was based on). `online = false` makes every request
 * fail the way fetch does without a connection.
 */
export function fakeServer() {
  let clock = Date.parse("2026-03-01T00:00:00.000Z");
  let ids = 0;
  const tick = () => new Date((clock += 1000)).toISOString();
  const notes = new Map<string, Note>();
  const folders = new Set<string>();
  const log: string[] = [];
  const state = { online: true, failNext: null as null | number };

  const addFolders = (p: string) => {
    const parts = p.split("/").slice(0, -1);
    for (let i = 1; i <= parts.length; i++) folders.add(parts.slice(0, i).join("/"));
  };
  const free = (p: string) => {
    let out = p;
    for (let i = 1; [...notes.values()].some((n) => n.path === out); i++) out = `${p} ${i}`;
    return out;
  };
  const view = (n: Note) => ({ id: n.id, vaultId: "v", path: n.path, name: base(n.path), content: n.content, frontmatter: null, createdAt: n.createdAt, updatedAt: n.updatedAt });

  const server = {
    notes,
    folders,
    log,
    state,
    tick,
    /** Put a note straight into the server (another device wrote it). */
    put(path: string, content: string, id = `n${++ids}`) {
      const at = tick();
      const prev = notes.get(id);
      notes.set(id, { id, path, content, createdAt: prev?.createdAt ?? at, updatedAt: at });
      addFolders(path);
      return id;
    },
    byPath: (p: string) => [...notes.values()].find((n) => n.path === p),
  };

  async function handle(url: string, init: RequestInit): Promise<Response> {
    if (!state.online) throw new TypeError("Network request failed");
    if (state.failNext) {
      const s = state.failNext;
      state.failNext = null;
      return json({ error: "boom" }, s);
    }
    const u = new URL(url);
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : {};
    const path = u.pathname;
    log.push(`${method} ${path}`);
    const m = /^\/api\/notes\/([^/]+)$/.exec(path);
    if (path === "/api/notes" && method === "GET") {
      return json({
        notes: [...notes.values()].sort((a, b) => a.path.localeCompare(b.path)).map((n) => ({ id: n.id, path: n.path, name: base(n.path), updatedAt: n.updatedAt })),
        folders: [...folders].sort(),
      });
    }
    if (path === "/api/notes" && method === "POST") {
      const p = free(body.path || "Untitled");
      const id = server.put(p, body.content ?? "");
      return json({ id, path: p, name: base(p) });
    }
    if (path === "/api/notes/batch" && method === "POST") {
      return json({ notes: (body.ids as string[]).map((id) => notes.get(id)).filter(Boolean).map((n) => view(n!)) });
    }
    if (m && m[1] !== "batch") {
      const n = notes.get(m[1]);
      if (!n) return json({ error: "Note not found" }, 404);
      if (method === "GET") return json({ ...view(n), backlinks: [] });
      if (method === "DELETE") {
        notes.delete(n.id);
        return json({ ok: true });
      }
      if (method === "PATCH") {
        if (body.baseUpdatedAt && body.baseUpdatedAt !== n.updatedAt)
          return json({ error: "conflict", note: { id: n.id, content: n.content, updatedAt: n.updatedAt } }, 409);
        const out: Record<string, unknown> = { id: n.id };
        if (body.content !== undefined) {
          n.content = body.content;
          n.updatedAt = tick();
          out.updatedAt = n.updatedAt;
        }
        if (body.path !== undefined) {
          n.path = free(body.path);
          addFolders(n.path);
          Object.assign(out, { path: n.path, name: base(n.path), updatedLinks: 0 });
        }
        return json(out);
      }
    }
    if (path === "/api/folders") {
      if (method === "POST") {
        folders.add(body.path);
        addFolders(`${body.path}/x`);
        return json({ ok: true });
      }
      if (method === "PATCH") {
        for (const n of notes.values()) if (within(n.path, body.from)) n.path = body.to + n.path.slice(body.from.length);
        for (const f of [...folders])
          if (within(f, body.from)) {
            folders.delete(f);
            folders.add(body.to + f.slice(body.from.length));
          }
        return json({ ok: true });
      }
      if (method === "DELETE") {
        const p = u.searchParams.get("path")!;
        for (const n of [...notes.values()]) if (within(n.path, p)) notes.delete(n.id);
        for (const f of [...folders]) if (within(f, p)) folders.delete(f);
        return json({ ok: true });
      }
    }
    if (path === "/api/resolve") {
      const hit = [...notes.values()].find((n) => n.path.toLowerCase() === String(body.target).toLowerCase() || base(n.path).toLowerCase() === String(body.target).toLowerCase());
      if (hit) return json({ id: hit.id, path: hit.path, name: base(hit.path) });
      if (!body.create) return json({ id: null });
      const id = server.put(body.target, "");
      return json({ id, path: body.target, name: base(body.target), created: true });
    }
    if (path === "/api/search") {
      const q = (u.searchParams.get("q") ?? "").toLowerCase();
      const hits = [...notes.values()].filter((n) => n.content.toLowerCase().includes(q)).map((n) => ({ id: n.id, path: n.path, name: base(n.path), snippet: "", snippets: [], matchCount: 1, updatedAt: n.updatedAt }));
      return json({ hits, hasMore: false, capped: false, suggestion: null, fuzzy: false, terms: [q] });
    }
    if (path === "/api/vault") return json({ id: "v", name: "Vault" });
    if (path === "/api/vaults") return json([{ id: "v", name: "Vault", notes: notes.size }]);
    return json({ error: "not found" }, 404);
  }

  const fetchImpl = ((url: string, init: RequestInit = {}) => handle(url, init)) as unknown as typeof fetch;
  const config = { baseUrl: () => "https://nexus.test", cookie: async () => "c=1", fetch: fetchImpl };
  return { server, config, api: createApi({ ...config, vault: () => null }) };
}
