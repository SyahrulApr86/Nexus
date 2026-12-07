import { MARK_START as S, MARK_STOP as E } from "@nexus/core/api-types";
import { parseQuery } from "@nexus/core/search-query";
import { ftsQuery, searchDocs, type SearchDoc } from "@/data/local/search";

const doc = (id: string, name: string, content: string, extra: Partial<SearchDoc> = {}): SearchDoc => ({
  id,
  path: name,
  name,
  content,
  tags: [],
  frontmatter: null,
  updatedAt: "2026-01-01T00:00:00.000Z",
  createdAt: null,
  ...extra,
});

const docs = [
  doc("a", "Meeting notes", "We discussed the roadmap.\n- [ ] email Sam\n- [x] book room", { tags: ["work", "work/q1"], updatedAt: "2026-01-03T00:00:00Z" }),
  doc("b", "Café", "Résumé of the trip. Roadmap later.", { path: "Travel/Café", frontmatter: { status: "draft" } }),
  doc("c", "Ideas", "# Alpha\nnothing here\n# Beta\nroadmap ideas", { updatedAt: "2026-01-02T00:00:00Z" }),
];
const ids = (q: string, sort?: "relevance" | "modified" | "name") => searchDocs(q, docs, { sort }).hits.map((h) => h.id);

it("matches word prefixes with accents folded, in names and text", () => {
  expect(ids("road").sort()).toEqual(["a", "b", "c"]);
  expect(ids("resume")).toEqual(["b"]);
  expect(ids("cafe")).toEqual(["b"]);
  expect(ids("meet")).toEqual(["a"]);
  expect(ids("oadmap")).toEqual([]);
});

it("supports the server's operators", () => {
  expect(ids("tag:work")).toEqual(["a"]);
  expect(ids("tag:work/q1")).toEqual(["a"]);
  expect(ids("path:travel")).toEqual(["b"]);
  expect(ids("file:idea")).toEqual(["c"]);
  expect(ids("[status:draft]")).toEqual(["b"]);
  expect(ids("task-todo:email")).toEqual(["a"]);
  expect(ids("task-done:email")).toEqual([]);
  expect(ids("roadmap -trip").sort()).toEqual(["a", "c"]);
  expect(ids("trip OR ideas").sort()).toEqual(["b", "c"]);
  expect(ids('"roadmap ideas"')).toEqual(["c"]);
  expect(ids("section:(beta roadmap)")).toEqual(["c"]);
  expect(ids("section:(alpha roadmap)")).toEqual([]);
  expect(ids("/R[eé]sum/")).toEqual(["b"]);
});

it("ranks name matches first and sorts on request", () => {
  expect(ids("roadmap OR meeting")[0]).toBe("a");
  expect(ids("roadmap", "modified")).toEqual(["a", "c", "b"]);
  expect(ids("roadmap", "name")).toEqual(["b", "c", "a"]);
});

it("returns marked snippets, terms and paging", () => {
  const r = searchDocs("roadmap", docs, { limit: 2 });
  expect(r.hits).toHaveLength(2);
  expect(r.hasMore).toBe(true);
  expect(r.terms).toEqual(["roadmap"]);
  const b = searchDocs("resume", docs).hits[0];
  expect(b.snippet).toBe(`${S}Résumé${E} of the trip. Roadmap later.`);
  expect(b.matchCount).toBe(1);
  expect(searchDocs("", docs).hits).toEqual([]);
});

it("builds an FTS5 prefilter only from required words", () => {
  expect(ftsQuery(parseQuery("Road map"))).toBe('"road"* AND "map"*');
  expect(ftsQuery(parseQuery("a OR b"))).toBeNull();
  expect(ftsQuery(parseQuery("tag:x"))).toBeNull();
});
