import { LocalStore, indexOf } from "@/data/local/store";
import { nodeSql } from "./helpers/node-sql";

const note = (id: string, path: string, content: string, updatedAt = "2026-01-01T00:00:00.000Z") => ({
  id,
  vaultId: "v",
  path,
  name: path.split("/").pop()!,
  content,
  frontmatter: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt,
});

async function store() {
  return LocalStore.open(nodeSql());
}

it("keeps the server tree and says which notes need their content", async () => {
  const s = await store();
  const r = await s.replaceTree("v", {
    notes: [
      { id: "a", path: "A", name: "A", updatedAt: "t1" },
      { id: "b", path: "F/B", name: "B", updatedAt: "t1" },
    ],
    folders: ["F"],
  });
  expect(r.stale.sort()).toEqual(["a", "b"]);
  await s.putNotes("v", [note("a", "A", "hello", "t1")]);
  expect(await s.staleIds("v")).toEqual(["b"]);
  const again = await s.replaceTree("v", { notes: [{ id: "a", path: "A2", name: "A2", updatedAt: "t1" }], folders: [] });
  expect(again).toEqual({ stale: [], removed: ["b"] });
  expect(await s.tree("v")).toEqual({ notes: [{ id: "a", path: "A2", name: "A2", updatedAt: "t1" }], folders: [] });
  expect((await s.note("v", "a"))?.content).toBe("hello");
});

it("marks content stale when the server version moves, and compares versions as instants", async () => {
  const s = await store();
  await s.putNotes("v", [note("a", "A", "x", "2026-01-01T00:00:00.000Z")]);
  expect((await s.replaceTree("v", { notes: [{ id: "a", path: "A", name: "A", updatedAt: "2026-01-01T00:00:00Z" }], folders: [] })).stale).toEqual([]);
  expect((await s.replaceTree("v", { notes: [{ id: "a", path: "A", name: "A", updatedAt: "2026-01-02T00:00:00Z" }], folders: [] })).stale).toEqual(["a"]);
});

it("keeps vaults apart", async () => {
  const s = await store();
  await s.putNotes("v1", [note("a", "A", "one")]);
  await s.putNotes("v2", [note("b", "B", "two")]);
  expect((await s.tree("v1")).notes.map((n) => n.id)).toEqual(["a"]);
  expect(await s.note("v2", "a")).toBeNull();
  await s.set("v1", "outbox", [1]);
  expect(await s.get("v2", "outbox")).toBeUndefined();
});

it("finds backlinks by name or path with the line of the first link", async () => {
  const s = await store();
  await s.putNotes("v", [
    note("t", "Projects/Target", "target"),
    note("x", "X", "intro\nsee [[Target]] here\n[[Projects/Target]] again"),
    note("y", "Y", "[[projects/target|alias]]"),
    note("z", "Z", "no links"),
  ]);
  const b = await s.backlinks("v", { id: "t", name: "Target", path: "Projects/Target" });
  expect(b).toEqual([
    { id: "x", path: "X", name: "X", context: "see [[Target]] here" },
    { id: "y", path: "Y", name: "Y", context: "[[projects/target|alias]]" },
  ]);
});

it("indexes tags from the body and frontmatter, and full text with accents folded", async () => {
  expect(indexOf("---\ntags: [fm]\n---\n#body [[L]]")).toEqual({ targets: ["l"], tags: ["fm", "body"] });
  const s = await store();
  await s.putNotes("v", [note("a", "Café notes", "Résumé of the meeting #work")]);
  expect(await s.match("v", '"resume"*')).toEqual(["a"]);
  expect(await s.match("v", '"cafe"*')).toEqual(["a"]);
  expect((await s.tagsOf("v", ["a"])).get("a")).toEqual(["work"]);
  // The text this device shows (a queued edit) is what full-text search sees.
  await s.indexText("v", "a", "Café notes", "something else");
  expect(await s.match("v", '"resume"*')).toEqual([]);
  await s.removeNotes("v", ["a"]);
  expect(await s.match("v", '"something"*')).toEqual([]);
  expect((await s.tagsOf("v", ["a"])).size).toBe(0);
});

it("applies a save the server accepted", async () => {
  const s = await store();
  await s.putNotes("v", [note("a", "A", "old", "t1")]);
  await s.saved("v", "a", "new [[Link]]", "t2");
  expect(await s.note("v", "a")).toMatchObject({ content: "new [[Link]]", contentAt: "t2", updatedAt: "t2" });
  expect(await s.backlinks("v", { id: "l", name: "Link", path: "Link" })).toHaveLength(1);
});

it("counts edits only this device has, across vaults, for the sign-out warning", async () => {
  const s = await store();
  expect(await s.unsynced()).toEqual({ queued: 0, conflicts: 0 });
  await s.set("v", "outbox", [{ kind: "save" }, { kind: "create" }]);
  await s.set("w", "outbox", [{ kind: "save" }]);
  await s.set("w", "conflicts", { a: {}, b: {} });
  await s.set("w", "bases", { a: {} });
  expect(await s.unsynced()).toEqual({ queued: 3, conflicts: 2 });
});
