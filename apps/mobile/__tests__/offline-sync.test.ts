import { localFirstRepository, type LocalSearchResult } from "@/data/local/repository";
import { OfflineSession, databaseName, wipeOffline } from "@/data/local/offline";
import type { DataChange } from "@/data/local/sync";
import type { NotesRepository } from "@/data/repository";
import { fakeServer } from "./helpers/fake-server";
import { nodeSql } from "./helpers/node-sql";

function setup() {
  const { server, config, api } = fakeServer();
  const listeners = new Set<(online: boolean) => void>();
  const network = {
    isOnline: () => server.state.online,
    subscribe: (fn: (online: boolean) => void) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
  const changes: DataChange[] = [];
  const notices: string[] = [];
  const conflicts: string[] = [];
  const session = new OfflineSession({
    name: "test.db",
    open: async () => nodeSql(),
    api: config,
    network,
    onData: (_v, c) => changes.push(c),
    onConflict: (_v, id) => conflicts.push(id),
    onNotice: (m) => notices.push(m),
  });
  const sync = session.vault(null);
  const repo: NotesRepository = localFirstRepository(api, sync);
  const setOnline = async (online: boolean) => {
    server.state.online = online;
    if (online) await session.net.check();
    else session.net.markUnreachable();
    listeners.forEach((l) => l(online));
  };
  return { server, session, sync, repo, changes, notices, conflicts, setOnline };
}

let open: OfflineSession[] = [];
function make() {
  const t = setup();
  open.push(t.session);
  return t;
}
afterEach(async () => {
  await Promise.all(open.map((s) => s.close()));
  open = [];
});

it("copies the vault to the device in batches and serves reads from it", async () => {
  const t = make();
  const a = t.server.put("Projects/Alpha", "alpha [[Beta]]");
  t.server.put("Beta", "beta");
  const tree = await t.repo.tree();
  expect(tree.notes.map((n) => n.path)).toEqual(["Beta", "Projects/Alpha"]);
  expect(tree.folders).toEqual(["Projects"]);
  expect(t.server.log).toContain("POST /api/notes/batch");
  expect(t.server.log.filter((l) => l.startsWith("GET /api/notes/"))).toEqual([]);

  await t.setOnline(false);
  const n = await t.repo.note(a);
  expect(n.content).toBe("alpha [[Beta]]");
  const beta = t.server.byPath("Beta")!.id;
  expect((await t.repo.note(beta)).backlinks.map((b) => b.path)).toEqual(["Projects/Alpha"]);
  expect(t.session.status.get().online).toBe(false);
});

it("queues an edit made offline and sends it against the version it was based on", async () => {
  const t = make();
  const id = t.server.put("Note", "one");
  await t.repo.tree();
  const before = await t.repo.note(id);
  await t.setOnline(false);
  const r = await t.repo.save(id, "one two", { content: before.content, updatedAt: before.updatedAt });
  expect(r.status).toBe("queued");
  expect(t.session.status.get().queued).toBe(1);
  // Reopening shows the queued text, still based on the server version.
  const shown = await t.repo.note(id);
  expect(shown).toMatchObject({ content: "one two", updatedAt: before.updatedAt });
  expect(t.server.notes.get(id)!.content).toBe("one");
  // A second offline save merges into the same queued entry.
  await t.repo.save(id, "one two three", { content: before.content, updatedAt: before.updatedAt });
  expect(t.sync.ops).toHaveLength(1);

  await t.setOnline(true);
  await t.sync.replay();
  expect(t.server.notes.get(id)!.content).toBe("one two three");
  expect(t.session.status.get().queued).toBe(0);
  const after = await t.repo.note(id);
  expect(after).toMatchObject({ content: "one two three", updatedAt: t.server.notes.get(id)!.updatedAt });
});

it("keeps later edits of a note behind its queued ones, even back online", async () => {
  const t = make();
  const id = t.server.put("Note", "a");
  await t.repo.tree();
  const n = await t.repo.note(id);
  await t.setOnline(false);
  await t.repo.save(id, "a b", { content: n.content, updatedAt: n.updatedAt });
  t.server.state.online = true;
  await t.session.net.check();
  // Online, but the note still has a queued edit: this save queues behind it.
  const r = await t.repo.save(id, "a b c", { content: n.content, updatedAt: n.updatedAt });
  expect(r.status).toBe("queued");
  await t.sync.replay();
  expect(t.server.notes.get(id)!.content).toBe("a b c");
});

it("creates a note offline once, with its final text and path, and maps the temporary id", async () => {
  const t = make();
  await t.repo.tree();
  await t.setOnline(false);
  const c = await t.repo.create("Inbox/Idea");
  expect(c.id.startsWith("local-")).toBe(true);
  const base = await t.repo.note(c.id);
  await t.repo.save(c.id, "my idea", { content: base.content, updatedAt: base.updatedAt });
  await t.repo.rename(c.id, "Inbox/Better idea");
  expect(t.sync.ops.map((o) => o.kind)).toEqual(["create"]);
  expect((await t.repo.tree()).notes.map((n) => n.path)).toEqual(["Inbox/Better idea"]);

  await t.setOnline(true);
  await t.sync.replay();
  const made = t.server.byPath("Inbox/Better idea")!;
  expect(made.content).toBe("my idea");
  expect(t.server.log.filter((l) => l === "POST /api/notes")).toHaveLength(1);
  // The screen still holds the temporary id: it now reads the server note.
  await t.sync.pull();
  expect((await t.repo.note(c.id)).content).toBe("my idea");
  expect(t.sync.resolveId(c.id)).toBe(made.id);
});

it("merges a queued edit with a change made elsewhere on other lines", async () => {
  const t = make();
  const id = t.server.put("Note", "a\nb\nc");
  await t.repo.tree();
  const n = await t.repo.note(id);
  await t.setOnline(false);
  await t.repo.save(id, "A\nb\nc", { content: n.content, updatedAt: n.updatedAt });
  t.server.put("Note", "a\nb\nC", id);
  await t.setOnline(true);
  const r = await t.sync.replay();
  expect(r?.conflicts).toBe(0);
  expect(t.server.notes.get(id)!.content).toBe("A\nb\nC");
});

it("holds a same-line conflict for the user instead of overwriting", async () => {
  const t = make();
  const id = t.server.put("Note", "a\nb");
  await t.repo.tree();
  const n = await t.repo.note(id);
  await t.setOnline(false);
  await t.repo.save(id, "mine\nb", { content: n.content, updatedAt: n.updatedAt });
  t.server.put("Note", "theirs\nb", id);
  await t.setOnline(true);
  const r = await t.sync.replay();
  expect(r?.conflicts).toBe(1);
  expect(t.server.notes.get(id)!.content).toBe("theirs\nb");
  expect(t.conflicts).toEqual([id]);
  expect(t.sync.heldConflict(id)).toMatchObject({ mine: "mine\nb", theirs: { content: "theirs\nb" } });
  expect(t.session.status.get().conflicts).toBe(1);
  await t.sync.clearConflict(id);
  expect(t.session.status.get().conflicts).toBe(0);
});

it("replays deletes and folder edits in order, keeping notes changed elsewhere", async () => {
  const t = make();
  const keep = t.server.put("Old/Keep", "k");
  const gone = t.server.put("Old/Gone", "g");
  const solo = t.server.put("Solo", "s");
  await t.repo.tree();
  await t.setOnline(false);
  await t.repo.remove(solo);
  await t.repo.mkdir("New");
  await t.repo.rmdir("Old");
  expect((await t.repo.tree()).notes).toEqual([]);
  t.server.put("Old/Keep", "changed elsewhere", keep);
  await t.setOnline(true);
  const r = await t.sync.replay();
  expect(r?.stopped).toBe("empty");
  expect(t.server.notes.has(solo)).toBe(false);
  expect(t.server.notes.has(gone)).toBe(false);
  expect(t.server.notes.get(keep)!.content).toBe("changed elsewhere");
  expect(t.server.folders.has("New")).toBe(true);
  expect(t.notices.join(" ")).toMatch(/1 note was kept/);
});

it("searches the device's copy while offline", async () => {
  const t = make();
  t.server.put("Trip", "Résumé of the trip");
  t.server.put("Work", "roadmap");
  await t.repo.tree();
  const online = (await t.repo.search("roadmap")) as LocalSearchResult;
  expect(online.local).toBeUndefined();
  await t.setOnline(false);
  const r = (await t.repo.search("resume")) as LocalSearchResult;
  expect(r.local).toBe(true);
  expect(r.hits.map((h) => h.name)).toEqual(["Trip"]);
});

it("retries after a server error with backoff, and keeps the edit until it lands", async () => {
  const t = make();
  const id = t.server.put("Note", "x");
  await t.repo.tree();
  const n = await t.repo.note(id);
  await t.setOnline(false);
  await t.repo.save(id, "xy", { content: n.content, updatedAt: n.updatedAt });
  t.server.state.online = true;
  await t.session.net.check();
  t.server.state.failNext = 503;
  const first = await t.sync.replay();
  expect(first?.stopped).toBe("serverError");
  expect(t.sync.ops).toHaveLength(1);
  const second = await t.sync.replay();
  expect(second?.stopped).toBe("empty");
  expect(t.server.notes.get(id)!.content).toBe("xy");
});

it("brings in changes from other devices and tells the screens what changed", async () => {
  const t = make();
  const id = t.server.put("Note", "v1");
  await t.repo.tree();
  t.changes.length = 0;
  t.server.put("Note", "v2", id);
  const gone = t.server.put("Other", "o");
  await t.sync.pull();
  t.server.notes.delete(gone);
  await t.sync.pull();
  expect(t.changes.flatMap((c) => c.notes ?? [])).toEqual(expect.arrayContaining([id]));
  expect(t.changes.flatMap((c) => c.removed ?? [])).toEqual([gone]);
  expect((await t.repo.note(id)).content).toBe("v2");
});

it("reads the vault list from the device offline", async () => {
  const t = make();
  await t.repo.tree();
  expect(await t.repo.vaults()).toEqual([{ id: "v", name: "Vault", notes: 0 }]);
  await t.setOnline(false);
  expect(await t.repo.vaults()).toEqual([{ id: "v", name: "Vault", notes: 0 }]);
});

it("says plainly when a vault was never synced and the phone is offline", async () => {
  const t = make();
  t.server.state.online = false;
  await expect(t.repo.tree()).rejects.toMatchObject({ status: 0 });
});

it("deletes the user's store on sign-out", async () => {
  const removed: string[] = [];
  const name = databaseName("https://nexus.test", "u1");
  expect(name).toMatch(/^nexus-offline-[0-9a-f]+\.db$/);
  expect(databaseName("https://nexus.test", "u2")).not.toBe(name);
  await wipeOffline("https://nexus.test", "u1", async (n) => void removed.push(n));
  expect(removed).toEqual([name]);
});
