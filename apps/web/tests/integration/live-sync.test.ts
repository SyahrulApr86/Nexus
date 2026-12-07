import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { db } from "@/db";
import { attachment, note as noteTable, user, vault } from "@/db/schema";
import { createToken } from "@/lib/api-tokens";
import { addBookmark } from "@/lib/bookmarks";
import { createFolder, createNote, deleteNote, renameNote, updateContent } from "@/lib/notes";
import type { VaultChange } from "@/lib/live/change";
import type { LiveMessage } from "@/lib/live/hub";
import { describeDb } from "./fixtures";

/*
 * Live vault changes end to end: the triggers in drizzle/0011_live_vault_change.sql, the
 * process-wide hub (src/lib/live/hub.ts) and the event stream route (GET /api/vault/events).
 */

const req = vi.hoisted(() => ({
  headers: new Headers(),
  users: new Map<string, { id: string; name: string; email: string }>(),
}));
vi.mock("next/headers", () => ({ headers: async () => req.headers }));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getAuth: () => ({
    api: {
      getSession: async ({ headers }: { headers: Headers }) => {
        const u = req.users.get(headers.get("x-test-user") ?? "");
        return u ? { user: u } : null;
      },
    },
  }),
}));

const eventsRoute = await import("@/app/api/vault/events/route");
const mcpRoute = await import("@/app/api/mcp/route");
const hub = await import("@/lib/live/hub");

const waitFor = async <T,>(fn: () => T | undefined | false, ms = 4000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
};

describeDb("live vault changes", () => {
  const A = `vitest-live-a-${randomUUID()}`;
  const B = `vitest-live-b-${randomUUID()}`;
  let a1 = "";
  let a2 = "";
  let b1 = "";
  /** A separate LISTEN of the raw trigger payloads. */
  let raw: postgres.Sql;
  const payloads: Record<string, unknown>[] = [];

  beforeAll(async () => {
    for (const id of [A, B]) {
      await db.insert(user).values({ id, name: id, email: `${id}@example.test` });
      req.users.set(id, { id, name: id, email: `${id}@example.test` });
    }
    [{ id: a1 }] = await db.insert(vault).values({ ownerId: A, name: "A1" }).returning({ id: vault.id });
    [{ id: a2 }] = await db.insert(vault).values({ ownerId: A, name: "A2" }).returning({ id: vault.id });
    [{ id: b1 }] = await db.insert(vault).values({ ownerId: B, name: "B1" }).returning({ id: vault.id });
    raw = postgres(process.env.TEST_DATABASE_URL!, { max: 1, connection: { application_name: "live-test-raw" } });
    await raw.listen(hub.VAULT_CHANNEL, (p) => {
      const x = JSON.parse(p) as Record<string, unknown>;
      if (x.v === a1 || x.v === a2 || x.v === b1) payloads.push(x);
    });
    await hub.ready();
  });

  afterEach(() => {
    payloads.length = 0;
  });

  afterAll(async () => {
    await raw?.end();
    await db.delete(user).where(sql`${user.id} in (${A}, ${B})`);
  });

  it("notifies note insert, content update, move and delete, without content", async () => {
    const n = await createNote(a1, "Live/First", "hello");
    const got = await waitFor(() => payloads.find((p) => p.e === "note" && p.o === "insert" && p.id === n.id));
    expect(got).toEqual({ v: a1, e: "note", o: "insert", id: n.id, p: "Live/First", u: expect.any(Number) });
    // createNote also made the folder.
    await waitFor(() => payloads.find((p) => p.e === "folder" && p.o === "insert" && p.p === "Live"));

    await updateContent(a1, n.id, "hello again, secret words");
    const up = await waitFor(() => payloads.find((p) => p.e === "note" && p.o === "update"));
    expect(up).toEqual({ v: a1, e: "note", o: "update", id: n.id, p: "Live/First", u: expect.any(Number) });
    // updated_at in epoch ms, the same instant the API reports.
    const row = await db.select({ at: noteTable.updatedAt }).from(noteTable).where(eq(noteTable.id, n.id));
    expect(up.u).toBe(row[0].at.getTime());
    expect(JSON.stringify(payloads)).not.toContain("secret");

    await renameNote(a1, n.id, "Live/Renamed");
    const mv = await waitFor(() => payloads.find((p) => p.o === "move"));
    expect(mv).toEqual({ v: a1, e: "note", o: "move", id: n.id, p: "Live/Renamed", f: "Live/First", u: expect.any(Number) });

    await deleteNote(a1, n.id);
    const del = await waitFor(() => payloads.find((p) => p.e === "note" && p.o === "delete"));
    expect(del).toMatchObject({ v: a1, id: n.id, p: "Live/Renamed" });
  });

  it("notifies folders, attachments and bookmarks", async () => {
    await createFolder(a1, "Empty");
    await waitFor(() => payloads.find((p) => p.e === "folder" && p.o === "insert" && p.p === "Empty"));
    const [att] = await db
      .insert(attachment)
      .values({ vaultId: a1, path: "img/x.png", mime: "image/png", size: 1, sha256: "a".repeat(64) })
      .returning({ id: attachment.id });
    await waitFor(() => payloads.find((p) => p.e === "attachment" && p.o === "insert" && p.id === att.id));
    await db.update(attachment).set({ path: "img/y.png" }).where(eq(attachment.id, att.id));
    const mv = await waitFor(() => payloads.find((p) => p.e === "attachment" && p.o === "move"));
    expect(mv).toMatchObject({ p: "img/y.png", f: "img/x.png" });
    const n = await createNote(a1, "Marked");
    await addBookmark(a1, n.id);
    const bm = await waitFor(() => payloads.find((p) => p.e === "bookmark"));
    expect(bm).toEqual({ v: a1, e: "bookmark", o: "insert", id: n.id });
  });

  it("an update that changes nothing the UI shows sends nothing", async () => {
    const n = await createNote(a1, "Quiet", "same");
    await waitFor(() => payloads.find((p) => p.id === n.id));
    payloads.length = 0;
    await db.execute(sql`update note set updated_at = now() where id = ${n.id}`);
    await new Promise((r) => setTimeout(r, 300));
    expect(payloads.filter((p) => p.id === n.id)).toEqual([]);
  });

  it("fans a change out only to the subscribers of that vault, batched", async () => {
    const seenA1: LiveMessage[] = [];
    const seenA2: LiveMessage[] = [];
    const seenB1: LiveMessage[] = [];
    const offs = [
      hub.subscribe(A, a1, (m) => seenA1.push(m)),
      hub.subscribe(A, a2, (m) => seenA2.push(m)),
      hub.subscribe(B, b1, (m) => seenB1.push(m)),
    ];
    try {
      const x = await createNote(a1, "Fan/One");
      await createNote(a1, "Fan/Two");
      const msg = await waitFor(() => seenA1.find((m) => m.type === "changes"));
      await new Promise((r) => setTimeout(r, hub.BATCH_MS * 3));
      const all = seenA1.flatMap((m) => (m.type === "changes" ? m.changes : []));
      expect(all.map((c: VaultChange) => c.path)).toEqual(expect.arrayContaining(["Fan/One", "Fan/Two"]));
      expect(all.every((c) => c.vaultId === a1)).toBe(true);
      // Both notes (and their folder) arrived in one or two messages, not one per row.
      expect(seenA1.length).toBeLessThanOrEqual(2);
      expect(msg.type).toBe("changes");
      expect(seenA2).toEqual([]);
      expect(seenB1).toEqual([]);
      void x;
    } finally {
      offs.forEach((off) => off());
    }
    expect(hub.hubStats().vaults.has(a1)).toBe(false);
    expect(hub.hubStats().users.has(A)).toBe(false);
  });

  it("a bulk change becomes one resync instead of hundreds of entries", async () => {
    const seen: LiveMessage[] = [];
    const off = hub.subscribe(A, a2, (m) => seen.push(m));
    try {
      await db.transaction(async (tx) => {
        await tx.execute(
          sql`insert into note (vault_id, path, name, content) select ${a2}, 'Bulk/n' || g, 'n' || g, '' from generate_series(1, ${hub.MAX_BATCH + 50}) g`,
        );
      });
      const m = await waitFor(() => seen.find((x) => x.type === "resync"));
      expect(m).toMatchObject({ type: "resync", reason: "overflow" });
      await new Promise((r) => setTimeout(r, hub.BATCH_MS * 3));
      expect(seen.filter((x) => x.type === "changes")).toEqual([]);
    } finally {
      off();
    }
  });

  it("tells every subscriber to resync after the LISTEN connection drops", async () => {
    const seen: LiveMessage[] = [];
    const off = hub.subscribe(A, a1, (m) => seen.push(m));
    try {
      // Kill the hub's LISTEN backend (not the raw test listener, which listens from another client).
      await db.execute(sql`
        select pg_terminate_backend(pid) from pg_stat_activity
        where datname = current_database() and pid <> pg_backend_pid() and query ilike 'listen%nexus_vault_change%'
          and pid not in (select pid from pg_stat_activity where application_name = 'live-test-raw')`);
      const m = await waitFor(() => seen.find((x) => x.type === "resync"), 15_000);
      expect(m).toMatchObject({ reason: "reconnect" });
      // And it listens again: a new change still arrives.
      await createNote(a1, "After/Drop");
      await waitFor(() => seen.find((x) => x.type === "changes" && x.changes.some((c) => c.path === "After/Drop")), 8000);
    } finally {
      off();
    }
  }, 30_000);

  it("caps the open streams per user", () => {
    const offs: (() => void)[] = [];
    try {
      for (let i = 0; i < hub.MAX_STREAMS_PER_USER; i++) offs.push(hub.subscribe(B, b1, () => {}));
      expect(() => hub.subscribe(B, b1, () => {})).toThrow(hub.TooManyStreams);
    } finally {
      offs.forEach((off) => off());
    }
    expect(hub.hubStats().users.has(B)).toBe(false);
  });

  /* ---------------- the route ---------------- */

  const open = (userId: string | null, vaultParam?: string, extra: Record<string, string> = {}) => {
    req.headers = new Headers({ ...(userId ? { "x-test-user": userId } : {}), ...extra });
    const ac = new AbortController();
    const url = `http://app.test/api/vault/events${vaultParam !== undefined ? `?vault=${vaultParam}` : ""}`;
    return { ac, res: eventsRoute.GET(new Request(url, { signal: ac.signal, headers: req.headers })) };
  };

  async function reader(res: Response) {
    const r = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const pump = (async () => {
      for (;;) {
        const { done, value } = await r.read().catch(() => ({ done: true, value: undefined }));
        if (done) return;
        buf += dec.decode(value, { stream: true });
      }
    })();
    return { text: () => buf, pump, cancel: () => r.cancel().catch(() => {}) };
  }

  it("refuses without a session, with only an MCP bearer token, and for someone else's vault", async () => {
    expect((await open(null, a1).res).status).toBe(401);
    const { token } = await createToken(A, a1, { name: "live", scope: "write" });
    expect((await open(null, a1, { authorization: `Bearer ${token}` }).res).status).toBe(401);
    expect((await open(A, b1).res).status).toBe(404);
    expect((await open(A, "not-a-uuid").res).status).toBe(404);
    expect((await open(A, a1, { "sec-fetch-site": "cross-site" }).res).status).toBe(403);
  });

  it("streams changes from an MCP write to the open workspace, and cleans up on abort", async () => {
    const { ac, res: pending } = open(A, a1);
    const res = await pending;
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("cache-control")).toContain("no-transform");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    const s = await reader(res);
    await waitFor(() => s.text().includes("event: ready"));
    expect(hub.hubStats().vaults.get(a1)).toBe(1);

    // A write through MCP, as Claude Code or Codex would make it.
    const { token } = await createToken(A, a1, { name: "agent", scope: "write" });
    const client = new Client({ name: "vitest", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL("http://app.test/api/mcp"), {
        fetch: async (input, init) => {
          const r = new Request(input, init);
          const h = new Headers(r.headers);
          h.set("x-forwarded-for", "10.9.9.9");
          const rq = new Request(r, { headers: h });
          return rq.method === "POST" ? mcpRoute.POST(rq) : rq.method === "GET" ? mcpRoute.GET(rq) : mcpRoute.DELETE(rq);
        },
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    try {
      const r = await client.callTool({ name: "create_note", arguments: { path: "From/Agent", content: "made by an agent" } });
      expect(r.isError).not.toBe(true);
    } finally {
      await client.close().catch(() => {});
    }
    await waitFor(() => s.text().includes('"path":"From/Agent"'));
    const block = s.text().split("\n\n").find((b) => b.includes("From/Agent"))!;
    expect(block).toMatch(/^id: \d+\nevent: changes\ndata: /);
    expect(block).not.toContain("made by an agent");

    ac.abort();
    await s.cancel();
    await waitFor(() => !hub.hubStats().vaults.has(a1));
    expect(hub.hubStats().users.has(A)).toBe(false);
  });

  it("past the per-user cap the stream says so and closes", async () => {
    const offs: (() => void)[] = [];
    try {
      for (let i = 0; i < hub.MAX_STREAMS_PER_USER; i++) offs.push(hub.subscribe(A, a1, () => {}));
      const res = await open(A, a1).res;
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toContain("event: limit");
    } finally {
      offs.forEach((off) => off());
    }
  });
});
