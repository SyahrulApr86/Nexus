import { describe, expect, it } from "vitest";
import type { SearchHit, SearchOptions, SearchResult } from "@/components/workspace/api";
import { collect, MAX_LIMIT, MAX_OFFSET, PAGE } from "@/components/workspace/search/paging";
import { consumeJump, queueJump } from "@/components/workspace/search/jump";

/* Search view paging (refresh keeps "Load more" pages) and the jump-to-match hand-over. */

const hit = (i: number, path = `n${i}`): SearchHit => ({
  id: `id${i}`,
  path,
  name: path,
  snippet: "",
  snippets: [],
  matchCount: 0,
  updatedAt: "",
});

/** A fake engine over `all`, recording every request. Like /api/search it clamps the offset at `cap`. */
function engine(all: SearchHit[], cap = Infinity) {
  const calls: SearchOptions[] = [];
  const search = async (_q: string, opts: SearchOptions): Promise<SearchResult> => {
    calls.push(opts);
    const offset = Math.min(cap, opts.offset ?? 0);
    const limit = Math.min(MAX_LIMIT, opts.limit ?? PAGE);
    return { hits: all.slice(offset, offset + limit), hasMore: offset + limit < all.length, suggestion: null, fuzzy: false, terms: ["x"] };
  };
  return { search, calls };
}

describe("collect", () => {
  const all = Array.from({ length: 230 }, (_, i) => hit(i));

  it("fetches one page for a new query", async () => {
    const e = engine(all);
    const r = await collect(e.search, "x", { sort: "relevance", count: PAGE });
    expect(r.hits).toHaveLength(PAGE);
    expect(r.next).toBe(PAGE);
    expect(r.hasMore).toBe(true);
    expect(e.calls).toEqual([{ sort: "relevance", offset: 0, limit: PAGE }]);
  });

  it("a refresh after two Load more clicks keeps all 150 hits, 100 at a time", async () => {
    const e = engine(all);
    const r = await collect(e.search, "x", { sort: "modified", count: 150 });
    expect(r.hits.map((h) => h.id)).toEqual(all.slice(0, 150).map((h) => h.id));
    expect(e.calls).toEqual([
      { sort: "modified", offset: 0, limit: 100 },
      { sort: "modified", offset: 100, limit: 50 },
    ]);
  });

  it("Load more appends from the engine offset and drops hits already shown", async () => {
    const e = engine(all);
    const r = await collect(e.search, "x", { sort: "relevance", offset: 50, count: PAGE, seen: new Set(["id50", "id51"]) });
    expect(r.hits).toHaveLength(48);
    expect(r.hits[0].id).toBe("id52");
    expect(r.next).toBe(100);
  });

  it("stops at the end of the results", async () => {
    const e = engine(all.slice(0, 30));
    const r = await collect(e.search, "x", { sort: "relevance", count: 150 });
    expect(r.hits).toHaveLength(30);
    expect(r.hasMore).toBe(false);
    expect(e.calls).toHaveLength(1);
  });

  it("a folder filter that drops a whole page fetches on, within bounds", async () => {
    const mixed = [...Array.from({ length: 120 }, (_, i) => hit(i, `Archive/Projects/${i}`)), hit(500, "Projects/real")];
    const e = engine(mixed);
    const r = await collect(e.search, "x", { sort: "relevance", count: PAGE, keep: (h) => h.path.startsWith("Projects/") });
    expect(r.hits.map((h) => h.path)).toEqual(["Projects/real"]);
    expect(r.hasMore).toBe(false);
    const never = engine(Array.from({ length: 5000 }, (_, i) => hit(i)));
    const none = await collect(never.search, "x", { sort: "relevance", count: PAGE, keep: () => false });
    expect(none.hits).toEqual([]);
    expect(never.calls.length).toBeLessThanOrEqual(10);
  });
});

describe("collect near the engine's offset cap", () => {
  const all = Array.from({ length: 1500 }, (_, i) => hit(i));

  it("Load more stops at MAX_OFFSET instead of asking past it", async () => {
    const e = engine(all, MAX_OFFSET);
    const shown: SearchHit[] = [];
    let offset = 0;
    let hasMore = true;
    let clicks = 0;
    while (hasMore && clicks < 40) {
      const r = await collect(e.search, "x", { sort: "relevance", offset, count: PAGE, seen: new Set(shown.map((h) => h.id)) });
      shown.push(...r.hits);
      offset = r.next;
      hasMore = r.hasMore;
      clicks++;
    }
    expect(hasMore).toBe(false);
    expect(clicks).toBe(MAX_OFFSET / PAGE);
    expect(shown.map((h) => h.id)).toEqual(all.slice(0, MAX_OFFSET).map((h) => h.id));
    expect(offset).toBe(MAX_OFFSET);
    for (const c of e.calls) expect((c.offset ?? 0) + (c.limit ?? 0)).toBeLessThanOrEqual(MAX_OFFSET);
  });

  it("a Load more from the cap makes no request", async () => {
    const e = engine(all, MAX_OFFSET);
    const r = await collect(e.search, "x", { sort: "relevance", offset: MAX_OFFSET, count: PAGE });
    expect(e.calls).toEqual([]);
    expect(r).toMatchObject({ hits: [], hasMore: false, next: MAX_OFFSET });
  });

  it("a refresh of more than MAX_OFFSET loaded hits fetches up to the cap", async () => {
    const e = engine(all, MAX_OFFSET);
    const r = await collect(e.search, "x", { sort: "modified", count: 1100 });
    expect(r.hits).toHaveLength(MAX_OFFSET);
    expect(r.hasMore).toBe(false);
    expect(e.calls).toHaveLength(10);
  });

  it("an answer made only of hits already shown ends the paging", async () => {
    // An engine with a lower cap than the client knows about.
    const e = engine(all, 200);
    const shown = new Set(all.slice(0, 300).map((h) => h.id));
    const r = await collect(e.search, "x", { sort: "relevance", offset: 300, count: PAGE, seen: shown });
    expect(r.hits).toEqual([]);
    expect(r.hasMore).toBe(false);
    expect(e.calls).toHaveLength(1);
  });
});

describe("queueJump", () => {
  it("a jump without terms clears an older pending jump", () => {
    queueJump("n1", ["zzz"]);
    queueJump("n1", []);
    let got: string[] | null = null;
    expect(
      consumeJump("n1", (t) => {
        got = t;
        return true;
      }),
    ).toBe(false);
    expect(got).toBeNull();
  });
  it("hands the terms to the note's view once", () => {
    queueJump("n2", ["a", " a ", "b"]);
    let got: string[] = [];
    expect(consumeJump("n2", (t) => ((got = t), true))).toBe(true);
    expect(got).toEqual(["a", "b"]);
    expect(consumeJump("n2", () => true)).toBe(false);
  });
});
