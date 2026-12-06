import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { markedWords, parseSnippet, Snippet } from "@/components/workspace/search/snippet";
import { clearHistory, HISTORY_MAX, pushHistory, readHistory, removeHistory, type KV } from "@/components/workspace/search/history";
import { folderQuery, folderScope, inFolder, insertOperator, OPERATORS } from "@/components/workspace/search/operators";
import { normalizeSearch, plainTerms } from "@/components/workspace/api";

/* Search view helpers: snippet marks, recent-search history, operators and the API answer shape. */

describe("parseSnippet", () => {
  it("splits << >> into marks", () => {
    expect(parseSnippet("a <<b>> c <<d>>")).toEqual([
      { text: "a ", mark: false },
      { text: "b", mark: true },
      { text: " c ", mark: false },
      { text: "d", mark: true },
    ]);
  });
  it("keeps unpaired markers as text", () => {
    expect(parseSnippet("x << y")).toEqual([{ text: "x << y", mark: false }]);
    expect(parseSnippet("x >> y <<z>>")).toEqual([
      { text: "x >> y ", mark: false },
      { text: "z", mark: true },
    ]);
  });
  it("renders markup in a snippet as text, never as HTML", () => {
    const html = renderToStaticMarkup(createElement(Snippet, { text: `<img src=x onerror="alert(1)"> <<<script>alert(1)</script>>>` }));
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;img src=x");
    expect(html).toContain("<mark");
    expect(html).toMatch(/<mark[^>]*>&lt;script&gt;alert\(1\)&lt;\/script<\/mark>/);
  });
  it("leaves << and >> in the note text (C++, heredocs) unmarked", () => {
    expect(parseSnippet("cout << x; <<match>> y >> z")).toEqual([
      { text: "cout << x; ", mark: false },
      { text: "match", mark: true },
      { text: " y >> z", mark: false },
    ]);
  });
  it("reads control-character delimiters when the engine sends them", () => {
    expect(parseSnippet("a << b \u0002hit\u0003 c >> d")).toEqual([
      { text: "a << b ", mark: false },
      { text: "hit", mark: true },
      { text: " c >> d", mark: false },
    ]);
  });
  it("marks a /regex/ match that starts or ends with a space", () => {
    expect(parseSnippet("see << foo>> here")).toEqual([
      { text: "see ", mark: false },
      { text: " foo", mark: true },
      { text: " here", mark: false },
    ]);
    expect(parseSnippet("a <<x >> b")).toEqual([
      { text: "a ", mark: false },
      { text: "x ", mark: true },
      { text: " b", mark: false },
    ]);
    expect(markedWords(["see << foo>> here", "a <<x >> b"])).toEqual(["foo", "x"]);
    // Spaced out on both sides it is still note text.
    expect(parseSnippet("a << b >> c")).toEqual([{ text: "a << b >> c", mark: false }]);
  });
  it("collects the marked words of a hit", () => {
    expect(markedWords(["<<Running>> late", "we <<ran>> and <<running>>"])).toEqual(["running", "ran"]);
    expect(markedWords([])).toEqual([]);
  });
});

function memory(): KV & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe("search history", () => {
  it("keeps the newest first, without repeats, at most HISTORY_MAX, per vault", () => {
    const kv = memory();
    pushHistory("v1", "alpha", kv);
    pushHistory("v1", "beta", kv);
    expect(pushHistory("v1", "alpha", kv)).toEqual(["alpha", "beta"]);
    expect(readHistory("v2", kv)).toEqual([]);
    for (let i = 0; i < 15; i++) pushHistory("v1", `q${i}`, kv);
    const list = readHistory("v1", kv);
    expect(list).toHaveLength(HISTORY_MAX);
    expect(list[0]).toBe("q14");
  });
  it("ignores blank queries and trims", () => {
    const kv = memory();
    expect(pushHistory(null, "   ", kv)).toEqual([]);
    expect(pushHistory(null, "  tag:x ", kv)).toEqual(["tag:x"]);
  });
  it("removes one entry or clears all", () => {
    const kv = memory();
    pushHistory("v", "a", kv);
    pushHistory("v", "b", kv);
    expect(removeHistory("v", "a", kv)).toEqual(["b"]);
    expect(clearHistory("v", kv)).toEqual([]);
    expect(kv.map.size).toBe(0);
  });
  it("survives storage that throws or holds junk", () => {
    const broken: KV = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readHistory("v", broken)).toEqual([]);
    expect(pushHistory("v", "x", broken)).toEqual(["x"]);
    expect(clearHistory("v", broken)).toEqual([]);
    const junk = memory();
    junk.setItem("nexus-search-history@v", "{not json");
    expect(readHistory("v", junk)).toEqual([]);
    junk.setItem("nexus-search-history@v", JSON.stringify(["ok", 3, null, ""]));
    expect(readHistory("v", junk)).toEqual(["ok"]);
    expect(readHistory("v", null)).toEqual([]);
  });
});

describe("operators", () => {
  it("lists every operator once", () => {
    const examples = OPERATORS.map((o) => o.example);
    expect(new Set(examples).size).toBe(examples.length);
    for (const op of ["#tag", "path:", "file:", "line:", "section:", "content:", "task:", "task-todo:", "task-done:", "[status]", "match-case:", "/regex/", "-word"])
      expect(examples.some((e) => e.includes(op))).toBe(true);
  });
  it("appends after a space", () => {
    expect(insertOperator("", "#tag")).toBe("#tag");
    expect(insertOperator("harbour  ", "#tag")).toBe("harbour #tag");
  });
  it("builds a folder query", () => {
    expect(folderQuery("Projects/Q1 plans")).toBe('path:"Projects/Q1 plans/" ');
  });
  it("scopes a folder query to that folder only", () => {
    const q = `${folderQuery("Projects")}harbour`;
    expect(folderScope(q)).toBe("Projects");
    const paths = ["Projects/a", "Projects/sub/b", "Archive/Projects/c", "Old Projects/d", "MyProjects/e", "projects/f", "Projects"];
    expect(paths.filter((p) => inFolder(p, "Projects"))).toEqual(["Projects/a", "Projects/sub/b"]);
    // Only the shape folderQuery writes: not negated, not unquoted, not without the slash, not in a group.
    expect(folderScope('-path:"Projects/" x')).toBeNull();
    expect(folderScope("path:Projects/ x")).toBeNull();
    expect(folderScope('path:"Projects" x')).toBeNull();
    expect(folderScope('(path:"Projects/" OR x)')).toBeNull();
    expect(folderScope("harbour")).toBeNull();
  });
  it("does not scope a folder that is OR-ed, grouped or negated as a group", () => {
    expect(folderScope('a OR path:"Projects/"')).toBeNull();
    expect(folderScope('path:"Projects/" OR a')).toBeNull();
    expect(folderScope('( a OR path:"Projects/" )')).toBeNull();
    expect(folderScope('-( a path:"Projects/" )')).toBeNull();
    expect(folderScope('line:(a path:"Projects/")')).toBeNull();
    expect(folderScope('path:"Projects/"x')).toBeNull();
    // A group beside it is fine: every hit still has to be in the folder.
    expect(folderScope('path:"Projects/" ( a OR b ) -c')).toBe("Projects");
    expect(folderScope('"a OR b" path:"Projects/"')).toBe("Projects");
    expect(folderScope('path:"Projects/Q1 plans/" harbour')).toBe("Projects/Q1 plans");
  });
  it("scopes a folder whose name has a quote", () => {
    const q = folderQuery('Say "hi" notes');
    expect(q).not.toContain('hi"/');
    expect(q).toBe('path:" notes" ');
    expect(folderScope(`${q}word`)).toBe('Say "hi" notes');
  });
});

describe("normalizeSearch", () => {
  it("passes a SearchResult through", () => {
    const r = normalizeSearch(
      {
        hits: [{ id: "1", path: "a", name: "a", snippet: "<<x>>", snippets: ["<<x>>", "<<x>> y"], matchCount: 2, updatedAt: "2026-01-01" }],
        hasMore: true,
        suggestion: "harbor",
        fuzzy: true,
        terms: ["x"],
      },
      "x",
    );
    expect(r.hasMore).toBe(true);
    expect(r.suggestion).toBe("harbor");
    expect(r.fuzzy).toBe(true);
    expect(r.hits[0].snippets).toHaveLength(2);
    expect(r.terms).toEqual(["x"]);
  });
  it("wraps the old bare array answer", () => {
    const r = normalizeSearch([{ id: "1", path: "a", name: "a", snippet: "<<x>>" }], 'harbour "two words" -nope #tag path:x (a OR b)');
    expect(r.hits[0]).toMatchObject({ snippets: ["<<x>>"], matchCount: 0 });
    expect(r.hasMore).toBe(false);
    expect(r.terms).toEqual(["harbour", "two words", "a", "b"]);
  });
  it("plainTerms skips operators", () => {
    expect(plainTerms('line:(x y) -"no" Café')).toEqual(["café"]);
  });
  it("plainTerms keeps quoted operator values and excluded groups out", () => {
    expect(plainTerms('line:"brown fox" x')).toEqual(["x"]);
    expect(plainTerms('[status:"two words"] foo')).toEqual(["foo"]);
    expect(plainTerms("-(alpha beta) gamma")).toEqual(["gamma"]);
    expect(plainTerms('path:"My notes/" bar')).toEqual(["bar"]);
    expect(plainTerms("line:-(a b) task:(c d) [p:(e OR f)] /g h/ keep")).toEqual(["keep"]);
    expect(plainTerms("(one OR two) -(three (four)) five")).toEqual(["one", "two", "five"]);
    expect(plainTerms('"open phrase')).toEqual(["open phrase"]);
  });
  it("keeps the engine's terms as they are, [] included", () => {
    expect(normalizeSearch({ hits: [], terms: [] }, 'path:"My notes/" bar').terms).toEqual([]);
    expect(normalizeSearch({ hits: [], terms: ["run"] }, "running").terms).toEqual(["run"]);
    expect(normalizeSearch({ hits: [] }, "bar").terms).toEqual(["bar"]);
  });
});
