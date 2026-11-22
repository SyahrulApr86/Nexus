import { describe, expect, it } from "vitest";
import type { SearchHit, SearchOptions, SearchResult } from "@/components/workspace/api";
import { collect, MAX_LIMIT, PAGE } from "@/components/workspace/search/paging";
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

/** A fake engine over `all`, recording every request. */
function engine(all: SearchHit[]) {
  const calls: SearchOptions[] = [];
  const search = async (_q: string, opts: SearchOptions): Promise<SearchResult> => {
    calls.push(opts);
    const offset = opts.offset ?? 0;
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
